/**
 * Distributed rate limits for authentication endpoints.
 *
 * Sliding windows in Redis, so every server instance shares one count. A
 * request is checked against all of its rules and recorded in one Lua script:
 * parallel requests cannot slip past a limit, and a rejected request is not
 * recorded, so retrying never extends a block.
 *
 * Each action has its own key namespace. Per-IP limits are deliberately high:
 * a whole college can sit behind one public address. The per-email limits are
 * what stop abuse of a single account.
 *
 * Every number can be changed with the environment variable named beside it.
 * See docs/AUTH_RATE_LIMITS.md.
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { log } from "@repo/logger";
import { AuthStoreUnavailableError, authRedis, redisCall } from "./auth-redis";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface LimitRule {
  key: string;
  windowMs: number;
  max: number;
}

function setting(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= 1) return value;
  log.warn("[auth-limits] Ignoring a limit that is not a positive whole number", { name });
  return fallback;
}

function rule(namespace: string, id: string, windowMs: number, max: number): LimitRule {
  return { key: `rl:auth:${namespace}:${id}`, windowMs, max };
}

export const authLimits = {
  registerIp: (ip: string) =>
    rule("register-ip", ip, MINUTE, setting("RATE_LIMIT_REGISTER_IP_PER_MINUTE", 300)),
  registerEmail: (email: string) =>
    rule("register-email", email, HOUR, setting("RATE_LIMIT_REGISTER_EMAIL_PER_HOUR", 5)),

  otpSendIp: (ip: string) =>
    rule("otp-send-ip", ip, 10 * MINUTE, setting("RATE_LIMIT_OTP_SEND_IP_PER_10_MINUTES", 300)),
  otpSendCooldown: (email: string) =>
    rule("otp-send-cooldown", email, setting("OTP_SEND_COOLDOWN_SECONDS", 60) * SECOND, 1),
  otpSendEmail: (email: string) =>
    rule("otp-send-email", email, HOUR, setting("RATE_LIMIT_OTP_SEND_EMAIL_PER_HOUR", 5)),
  // Across all users: protects the email provider's quota. Set these to what
  // the provider plan really allows.
  otpSendGlobalHourly: () =>
    rule("otp-send-global-hour", "all", HOUR, setting("RATE_LIMIT_OTP_SEND_GLOBAL_PER_HOUR", 500)),
  otpSendGlobalDaily: () =>
    rule("otp-send-global-day", "all", DAY, setting("RATE_LIMIT_OTP_SEND_GLOBAL_PER_DAY", 2_000)),

  otpVerifyIp: (ip: string) =>
    rule("otp-verify-ip", ip, 10 * MINUTE, setting("RATE_LIMIT_OTP_VERIFY_IP_PER_10_MINUTES", 600)),
  passwordResetGuess: (email: string) =>
    rule("pwreset-guess", email, 10 * MINUTE, maxOtpAttempts()),

  loginIp: (ip: string) =>
    rule("login-ip", ip, MINUTE, setting("RATE_LIMIT_LOGIN_IP_PER_MINUTE", 300)),

  checkEmailIp: (ip: string) =>
    rule("check-email-ip", ip, MINUTE, setting("RATE_LIMIT_CHECK_EMAIL_IP_PER_MINUTE", 600)),
};

/** Requests per minute for the coarse flood guard in proxy.ts. */
export const floodLimits = {
  perIp: () => setting("RATE_LIMIT_GENERAL_IP_PER_MINUTE", 1_000),
  perUser: () => setting("RATE_LIMIT_GENERAL_USER_PER_MINUTE", 300),
};

/** Wrong guesses allowed against one emailed code. */
export function maxOtpAttempts(): number {
  return setting("OTP_MAX_ATTEMPTS", 5);
}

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

export type CodeEmailReservation =
  | { ok: false; response: NextResponse }
  | {
      ok: true;
      /** Nothing was delivered: give everything back so the user can retry. */
      release: () => Promise<void>;
      /** No email was needed: keep the per-address limits, return the quota. */
      releaseQuota: () => Promise<void>;
    };

/**
 * Reserve the right to email a code to `email`: a short cooldown and an hourly
 * cap for the address, and the overall quota that protects the email provider.
 * Taken atomically before sending, so parallel requests send one message.
 */
export async function reserveCodeEmail(email: string): Promise<CodeEmailReservation> {
  const cooldown = authLimits.otpSendCooldown(email);
  const quota = [authLimits.otpSendGlobalHourly(), authLimits.otpSendGlobalDaily()];
  const rules = [cooldown, authLimits.otpSendEmail(email), ...quota];

  const result = await consumeLimits(rules);
  if (result.allowed) {
    return {
      ok: true,
      release: () => releaseLimits(result.member, rules),
      releaseQuota: () => releaseLimits(result.member, quota),
    };
  }

  if (quota.some((r) => r.key === result.rule.key)) {
    log.error("[auth-limits] Overall email send limit reached", { limit: result.rule.key });
    return {
      ok: false,
      response: NextResponse.json(
        {
          code: "EMAIL_CAPACITY_REACHED",
          message: "We can't send more verification emails right now. Please try again later.",
        },
        { status: 503, headers: { "Retry-After": String(result.retryAfterSeconds) } }
      ),
    };
  }
  return {
    ok: false,
    response: tooManyRequests(
      result.rule.key === cooldown.key
        ? "Please wait before requesting another code."
        : "Too many codes requested for this email address. Please try again later.",
      result.retryAfterSeconds
    ),
  };
}

export function emailDeliveryFailed(): NextResponse {
  return NextResponse.json(
    {
      code: "EMAIL_DELIVERY_FAILED",
      message: "We couldn't send the verification email. Please try again in a moment.",
    },
    { status: 503 }
  );
}

/** Forget the development in-process counts. Used by tests. */
export function resetInMemoryLimits(): void {
  memory.clear();
}
