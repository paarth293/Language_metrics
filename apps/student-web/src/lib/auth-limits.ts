/**
 * Distributed rate limits for authentication endpoints.
 *
 * Sliding windows in Redis, so every server instance shares one count. A
 * request is checked against all of its rules and recorded in one Lua script:
 * parallel requests cannot slip past a limit, and a rejected request is not
 * recorded, so retrying never extends a block.
 *
 * Per-IP limits are deliberately high: a whole college can sit behind one
 * public address. Guessing one account is stopped by lib/login-lockout.ts.
 *
 * Same engine as apps/teacher-web/src/lib/auth-limits.ts.
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { log } from "@repo/logger";
import { AuthStoreUnavailableError, authRedis, redisCall } from "./auth-redis";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

export interface LimitRule {
  key: string;
  windowMs: number;
  max: number;
}

function setting(name: string, raw: string | undefined, fallback: number): number {
  const text = raw?.trim();
  if (!text) return fallback;
  const value = Number(text);
  if (Number.isInteger(value) && value >= 1) return value;
  log.warn("[auth-limits] Ignoring a limit that is not a positive whole number", { name });
  return fallback;
}

function rule(namespace: string, id: string, windowMs: number, max: number): LimitRule {
  return { key: `rl:auth:${namespace}:${id}`, windowMs, max };
}

export const authLimits = {
  loginIp: (ip: string) =>
    rule(
      "login-ip",
      ip,
      MINUTE,
      setting("RATE_LIMIT_LOGIN_IP_PER_MINUTE", process.env.RATE_LIMIT_LOGIN_IP_PER_MINUTE, 300)
    ),
  tokenRefreshIp: (ip: string) =>
    rule(
      "token-refresh-ip",
      ip,
      MINUTE,
      setting("RATE_LIMIT_TOKEN_REFRESH_IP_PER_MINUTE", process.env.RATE_LIMIT_TOKEN_REFRESH_IP_PER_MINUTE, 300)
    ),
};

// KEYS: one per rule. ARGV: now, member, then windowMs and max for each rule.
// Returns {0, 0} when recorded, or {index of the blocking rule, ms to wait}.
const CONSUME_SCRIPT = `
local now = tonumber(ARGV[1])
local blocked, wait = 0, 0
for i = 1, #KEYS do
  local window = tonumber(ARGV[1 + i * 2])
  local max = tonumber(ARGV[2 + i * 2])
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  if redis.call('ZCARD', KEYS[i]) >= max then
    local oldest = redis.call('ZRANGE', KEYS[i], 0, 0, 'WITHSCORES')
    local remaining = window
    if oldest[2] then remaining = tonumber(oldest[2]) + window - now end
    if remaining > wait or blocked == 0 then blocked, wait = i, remaining end
  end
end
if blocked > 0 then return {blocked, wait} end
for i = 1, #KEYS do
  redis.call('ZADD', KEYS[i], now, ARGV[2])
  redis.call('PEXPIRE', KEYS[i], tonumber(ARGV[1 + i * 2]))
end
return {0, 0}
`;

/** Development-only stand-in for the sorted sets: key -> member -> timestamp. */
const memory = new Map<string, { windowMs: number; hits: Map<string, number> }>();

function consumeInMemory(rules: LimitRule[], now: number, member: string): [number, number] {
  let blocked = 0;
  let wait = 0;
  rules.forEach((r, index) => {
    const hits = memory.get(r.key)?.hits;
    if (!hits) return;
    for (const [id, at] of hits) if (at <= now - r.windowMs) hits.delete(id);
    if (hits.size < r.max) return;
    const remaining = Math.min(...hits.values()) + r.windowMs - now;
    if (remaining > wait || blocked === 0) [blocked, wait] = [index + 1, remaining];
  });
  if (blocked > 0) return [blocked, wait];
  for (const r of rules) {
    const entry = memory.get(r.key) ?? { windowMs: r.windowMs, hits: new Map<string, number>() };
    entry.hits.set(member, now);
    memory.set(r.key, entry);
  }
  return [0, 0];
}

export type LimitResult =
  | { allowed: true; member: string }
  | { allowed: false; rule: LimitRule; retryAfterSeconds: number };

/** Record one request against every rule, or none of them if any is full. */
export async function consumeLimits(rules: LimitRule[]): Promise<LimitResult> {
  const redis = authRedis();
  const now = Date.now();
  const member = `${now}-${randomUUID()}`;

  const [blocked, waitMs] = redis
    ? ((await redisCall(() =>
        redis.eval(
          CONSUME_SCRIPT,
          rules.length,
          ...rules.map((r) => r.key),
          now,
          member,
          ...rules.flatMap((r) => [r.windowMs, r.max])
        )
      )) as [number, number])
    : consumeInMemory(rules, now, member);

  if (blocked === 0) return { allowed: true, member };
  return {
    allowed: false,
    rule: rules[blocked - 1]!,
    retryAfterSeconds: Math.max(1, Math.ceil(waitMs / SECOND)),
  };
}

/**
 * Give back a recorded request, e.g. when no email was actually sent. Best
 * effort: if this fails the user waits out the window.
 */
export async function releaseLimits(member: string, rules: LimitRule[]): Promise<void> {
  try {
    const redis = authRedis();
    if (!redis) {
      for (const r of rules) memory.get(r.key)?.hits.delete(member);
      return;
    }
    await redisCall(() => Promise.all(rules.map((r) => redis.zrem(r.key, member))));
  } catch (error) {
    log.warn("[auth-limits] Could not release a rate limit entry", { error });
  }
}

export function tooManyRequests(message: string, retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { message, code: "RATE_LIMITED", retryAfterSeconds },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}

export function authUnavailable(): NextResponse {
  return NextResponse.json(
    {
      message: "Service temporarily unavailable. Please try again in a moment.",
      code: "SERVICE_UNAVAILABLE",
    },
    { status: 503, headers: { "Retry-After": "30" } }
  );
}

/**
 * Apply limits at the top of a route. Returns the response to send (429 when
 * over a limit, 503 when the limiter cannot be reached), or null to carry on.
 */
export async function enforceLimits(rules: LimitRule[], message: string): Promise<NextResponse | null> {
  try {
    const result = await consumeLimits(rules);
    return result.allowed ? null : tooManyRequests(message, result.retryAfterSeconds);
  } catch (error) {
    if (error instanceof AuthStoreUnavailableError) return authUnavailable();
    throw error;
  }
}

/** Forget the development in-process counts. Used by tests. */
export function resetInMemoryLimits(): void {
  memory.clear();
}
