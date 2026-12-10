/**
 * lib/redis-session.ts — Redis-backed refresh token session store
 *
 * Refresh tokens are stored in Redis:
 *   Key:   rt:{userId}:{sessionId}
 *   Value: JSON metadata (ip, ua, createdAt)
 *   TTL:   7 days
 *
 * Rotation: atomically deletes old key, creates new one.
 * If old key is gone → potential reuse/theft → return false.
 *
 * KNOWN DUPLICATION (docs/audits/error-log.md #N5 — flagged, not merged in this pass):
 * this file is functionally identical to packages/auth/src/redis-session.ts
 * (same key scheme, same functions, same rotation logic). admin-panel keeps
 * its own copy instead of depending on `@repo/auth` — likely because
 * `@repo/auth`'s index.ts also re-exports ./email and ./oauth, which pull in
 * @react-email/components and resend that admin-panel doesn't otherwise
 * need. Two copies of the same session-store logic means a bug fix or a
 * key-scheme change applied to one (as happened here — see the sweep/prod
 * guard fixes in ./rate-limit.ts) has to be remembered and reapplied to the
 * other by hand. Left as-is rather than wiring admin-panel to `@repo/auth`
 * blindly, since that dependency change couldn't be build-tested in this
 * pass — but the two files should be reconciled into one shared module
 * (e.g. a `@repo/auth/redis-session` subpath export admin-panel imports
 * directly, without pulling in the email/oauth exports) as a follow-up.
 */

import Redis from "ioredis";
import { log } from "@repo/logger";
import { reportOpsAlert } from "@repo/logger/ops-alert";

const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const REFRESH_GRACE_SECONDS = 15; // Concurrent-tab / prefetch race grace window

const ROTATE_WITH_GRACE_LUA = `
local oldVal = redis.call("GET", KEYS[1])
if oldVal then
  redis.call("DEL", KEYS[1])
  redis.call("SET", KEYS[2], ARGV[1], "EX", tonumber(ARGV[3]))
  redis.call("SET", KEYS[3], ARGV[2], "EX", tonumber(ARGV[4]))
  return {"ROTATED", ARGV[2]}
end
-- Follow the rotation chain: every rotation leaves a grace pointer from the
-- session it replaced to its successor, so a request carrying an older token
-- still finds the live session if that one rotated again inside the window.
local cur = redis.call("GET", KEYS[3])
for i = 1, 5 do
  if not cur then break end
  if redis.call("EXISTS", ARGV[5] .. cur) == 1 then
    return {"GRACE", cur}
  end
  cur = redis.call("GET", ARGV[5] .. "grace_" .. cur)
end
return {"NONE", ""}
`;

/**
 * The session store could not be reached or did not answer. A refresh that
 * fails this way is a temporary outage (503), not an invalid session.
 */
export class SessionStoreUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("Redis session store unavailable", { cause });
    this.name = "SessionStoreUnavailableError";
  }
}

export type RotateRefreshResult =
  | { status: "rotated" | "grace"; sessionId: string }
  | { status: "reused" };

let _client: Redis | null = null;

function getClient(): Redis {
  if (!_client) {
    const url = process.env.REDIS_URL;
    if (!url) {
      throw new Error("REDIS_URL is not set. Redis is required for refresh token storage.");
    }
    _client = new Redis(url, {
      lazyConnect: false,
      enableReadyCheck: true,
      // Bounded so a slow or unreachable Redis fails a command in seconds
      // instead of hanging the request: the old defaults (10 s connect timeout,
      // 3 retries) held a login for ~41 s with Redis blackholed.
      connectTimeout: 3000,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 200, 2000),
    });
    _client.on("error", (err) => {
      log.error("[Redis] Connection error", { error: err.message });
      void reportOpsAlert("redis_error", { scope: "admin-panel redis-session", reason: "Redis connection error.", error: err.message });
    });
  }
  return _client;
}

/** For /api/health: whether Redis answers PING within `timeoutMs`. Never throws. */
export async function pingSessionStore(timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      getClient().ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis ping timed out")), timeoutMs);
      }),
    ]);
    return reply === "PONG";
  } catch (error) {
    log.warn("[health] Redis ping failed", { error });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function rtKey(userId: string, sessionId: string) {
  return `rt:${userId}:${sessionId}`;
}

function rtGraceKey(userId: string, sessionId: string) {
  return `rt:${userId}:grace_${sessionId}`;
}

function rtPattern(userId: string) {
  return `rt:${userId}:*`;
}

export async function storeRefreshSession(
  userId: string,
  sessionId: string,
  meta?: { ip?: string; ua?: string }
): Promise<void> {
  const client = getClient();
  const value = JSON.stringify({ userId, ...meta, createdAt: Date.now() });
  await client.set(rtKey(userId, sessionId), value, "EX", REFRESH_TTL_SECONDS);
}

export async function verifyRefreshSession(
  userId: string,
  sessionId: string
): Promise<{ userId: string; ip?: string; ua?: string; createdAt: number } | null> {
  const client = getClient();
  const value = await client.get(rtKey(userId, sessionId));
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export async function rotateRefreshSessionWithGrace(
  userId: string,
  oldSessionId: string,
  newSessionId: string,
  meta?: { ip?: string; ua?: string }
): Promise<RotateRefreshResult> {
  const client = getClient();
  const oldKey = rtKey(userId, oldSessionId);
  const newKey = rtKey(userId, newSessionId);
  const graceKey = rtGraceKey(userId, oldSessionId);
  const prefix = `rt:${userId}:`;
  const value = JSON.stringify({ userId, ...meta, createdAt: Date.now() });

  let res: [string, string] | null;
  try {
    res = (await client.eval(
      ROTATE_WITH_GRACE_LUA,
      3,
      oldKey,
      newKey,
      graceKey,
      value,
      newSessionId,
      String(REFRESH_TTL_SECONDS),
      String(REFRESH_GRACE_SECONDS),
      prefix
    )) as [string, string] | null;
  } catch (error) {
    throw new SessionStoreUnavailableError(error);
  }

  if (res?.[0] === "ROTATED" && res[1]) {
    return { status: "rotated", sessionId: res[1] };
  }
  if (res?.[0] === "GRACE" && res[1]) {
    return { status: "grace", sessionId: res[1] };
  }
  return { status: "reused" };
}

export async function rotateRefreshSession(
  userId: string,
  oldSessionId: string,
  newSessionId: string,
  meta?: { ip?: string; ua?: string }
): Promise<boolean> {
  const result = await rotateRefreshSessionWithGrace(userId, oldSessionId, newSessionId, meta);
  return result.status === "rotated";
}

export async function revokeRefreshSession(userId: string, sessionId: string): Promise<void> {
  const client = getClient();
  await client.del(rtKey(userId, sessionId));
}

export async function revokeAllRefreshSessions(userId: string): Promise<void> {
  const client = getClient();
  const pattern = rtPattern(userId);
  let cursor = "0";
  do {
    const [nextCursor, keys] = await client.scan(cursor, "MATCH", pattern, "COUNT", 100);
    cursor = nextCursor;
    if (keys.length > 0) await client.del(...keys);
  } while (cursor !== "0");
}

/**
 * Mark a TOTP code as used for this admin. True the first time; false if
 * the same code was already accepted, so a code seen over a shoulder or
 * phished can't be replayed within its validity window (RFC 6238 §5.2).
 * Kept 120 s, longer than any window verifyTotpCode accepts. Throws
 * SessionStoreUnavailableError if Redis is down: sign-in fails closed.
 */
export async function claimTotpCode(userId: string, code: string): Promise<boolean> {
  try {
    const result = await getClient().set(`totp-used:${userId}:${code}`, "1", "EX", 120, "NX");
    return result === "OK";
  } catch (error) {
    throw new SessionStoreUnavailableError(error);
  }
}
