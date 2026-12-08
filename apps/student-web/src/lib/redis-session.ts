/**
 * lib/redis-session.ts — Refresh token session store
 *
 * Primary: Redis-backed using sorted sets.
 * Fallback: In-memory Map when Redis is unavailable (dev/local).
 *
 * Refresh tokens are stored:
 *   Key:   rt:{userId}:{sessionId}
 *   Value: JSON metadata (ip, ua, createdAt)
 *   TTL:   7 days
 *
 * Rotation: atomically deletes old key, creates new one.
 * If old key is gone → potential reuse/theft → return false.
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

export type RotateRefreshResult =
  | { status: "rotated" | "grace"; sessionId: string }
  | { status: "reused" };

let _client: Redis | null = null;
let _redisAvailable: boolean | null = null; // null = untested

// ── In-memory fallback (dev only) ──────────────────────────────────────────
const memStore = new Map<string, { value: string; expiresAt: number }>();

// PERFORMANCE FIX: revokeAllRefreshSessions() used to find a user's keys by
// regex-scanning every key in `memStore` (memScan(), removed below) — i.e.
// work proportional to the TOTAL number of active sessions across ALL
// users, every time any one user logged out everywhere or changed their
// password. This index tracks each user's own session keys directly, so
// that lookup is O(sessions for this user) instead of O(all sessions on
// this process) — only relevant when Redis isn't configured (this is the
// dev/local fallback), but cheap to fix and avoids the fallback becoming a
// real bottleneck under any kind of local load testing.
const memUserIndex = new Map<string, Set<string>>();

// Every in-memory key this module creates is `rt:{userId}:{sessionId}`
// (see rtKey() below) — pull the userId back out so memSet/memDel can keep
// memUserIndex in sync without every call site having to pass userId
// separately.
function userIdFromKey(key: string): string | null {
  const parts = key.split(":");
  return parts.length === 3 && parts[0] === "rt" ? parts[1] : null;
}

function memGet(key: string): string | null {
  const entry = memStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memStore.delete(key);
    const userId = userIdFromKey(key);
    if (userId) memUserIndex.get(userId)?.delete(key);
    return null;
  }
  return entry.value;
}

function memSet(key: string, value: string, ttlSeconds: number): void {
  memStore.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  const userId = userIdFromKey(key);
  if (userId) {
    let keys = memUserIndex.get(userId);
    if (!keys) {
      keys = new Set();
      memUserIndex.set(userId, keys);
    }
    keys.add(key);
  }
}

function memDel(key: string): void {
  memStore.delete(key);
  const userId = userIdFromKey(key);
  if (userId) {
    const keys = memUserIndex.get(userId);
    keys?.delete(key);
    if (keys && keys.size === 0) memUserIndex.delete(userId);
  }
}

function memKeysForUser(userId: string): string[] {
  return Array.from(memUserIndex.get(userId) ?? []);
}

// ── Redis client (lazy connect; in-memory fallback in development only) ────

// In production every instance must share one session store, so a session
// kept in one instance's memory is invisible to the rest: users get logged
// out at random and revoked sessions stay valid elsewhere. There we fail the
// request instead and let ioredis reconnect.
const isProduction = () => process.env.NODE_ENV === "production";

export class SessionStoreUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("Redis session store unavailable", { cause });
    this.name = "SessionStoreUnavailableError";
  }
}

function getClient(): Redis | null {
  if (_redisAvailable === false && !isProduction()) return null;

  if (!_client) {
    const url = process.env.REDIS_URL;
    if (!url) {
      if (isProduction()) throw new SessionStoreUnavailableError("REDIS_URL is not set");
      log.warn("[Redis] REDIS_URL not set — using in-memory session store.");
      _redisAvailable = false;
      return null;
    }
    _client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      enableReadyCheck: false,
      retryStrategy(times) {
        if (times > 2 && !isProduction()) return null; // stop retrying (dev)
        return Math.min(times * 200, isProduction() ? 2000 : 1000);
      },
    });
    _client.on("error", (err) => {
      log.error("[Redis] Connection error", { error: err.message });
      void reportOpsAlert("redis_error", { scope: "student-web redis-session", reason: "Redis connection error.", error: err.message });
      if (!isProduction()) _redisAvailable = false;
    });
    _client.on("connect", () => {
      _redisAvailable = true;
    });
  }

  return _client;
}

/** Try Redis; in development fall back to in-memory, in production throw. */
async function tryRedis<T>(fn: (client: Redis) => Promise<T>, fallback: () => T): Promise<T> {
  const client = getClient();
  if (!client) return fallback();

  try {
    // In production only the first caller connects; concurrent callers would
    // get "already connecting" from connect(), so their commands wait in the
    // offline queue instead.
    const shouldConnect = isProduction()
      ? client.status === "wait"
      : client.status !== "ready" && client.status !== "connect";
    if (shouldConnect) {
      await client.connect();
    }
    return await fn(client);
  } catch (err) {
    if (isProduction()) {
      log.error("[Redis] Session store operation failed", { error: err });
      throw new SessionStoreUnavailableError(err);
    }
    log.error("[Redis] Operation failed, falling back to in-memory", { error: err });
    _redisAvailable = false;
    return fallback();
  }
}

// ── Key helpers ────────────────────────────────────────────────────────────

function rtKey(userId: string, sessionId: string) {
  return `rt:${userId}:${sessionId}`;
}

function rtGraceKey(userId: string, sessionId: string) {
  return `rt:${userId}:grace_${sessionId}`;
}

function rtPattern(userId: string) {
  return `rt:${userId}:*`;
}

/** For /api/health: whether Redis answers PING within `timeoutMs`. */
export async function pingSessionStore(timeoutMs: number): Promise<"healthy" | "unconfigured" | "degraded"> {
  const client = getClient();
  if (!client) return "unconfigured";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      client.ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis ping timed out")), timeoutMs);
      }),
    ]);
    return reply === "PONG" ? "healthy" : "degraded";
  } catch (error) {
    log.warn("[health] Redis ping failed", { error });
    return "degraded";
  } finally {
    clearTimeout(timer);
  }
}

// ── Public API ─────────────────────────────────────────────────────────────

export async function storeRefreshSession(
  userId: string,
  sessionId: string,
  meta?: { ip?: string; ua?: string }
): Promise<void> {
  const key = rtKey(userId, sessionId);
  const value = JSON.stringify({ userId, ...meta, createdAt: Date.now() });

  await tryRedis(
    async (client) => { await client.set(key, value, "EX", REFRESH_TTL_SECONDS); },
    () => memSet(key, value, REFRESH_TTL_SECONDS)
  );
}

export async function verifyRefreshSession(
  userId: string,
  sessionId: string
): Promise<{ userId: string; ip?: string; ua?: string; createdAt: number } | null> {
  const key = rtKey(userId, sessionId);

  const raw = await tryRedis(
    (client) => client.get(key),
    () => memGet(key)
  );

  if (!raw) return null;
  try {
    return JSON.parse(raw);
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
  const oldKey = rtKey(userId, oldSessionId);
  const newKey = rtKey(userId, newSessionId);
  const graceKey = rtGraceKey(userId, oldSessionId);
  const prefix = `rt:${userId}:`;
  const value = JSON.stringify({ userId, ...meta, createdAt: Date.now() });

  return tryRedis(
    async (client) => {
      const res = (await client.eval(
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

      if (res?.[0] === "ROTATED" && res[1]) {
        return { status: "rotated", sessionId: res[1] };
      }
      if (res?.[0] === "GRACE" && res[1]) {
        return { status: "grace", sessionId: res[1] };
      }
      return { status: "reused" };
    },
    () => {
      const oldValue = memGet(oldKey);
      if (oldValue) {
        memDel(oldKey);
        memSet(newKey, value, REFRESH_TTL_SECONDS);
        memSet(graceKey, newSessionId, REFRESH_GRACE_SECONDS);
        return { status: "rotated", sessionId: newSessionId };
      }
      // Same chain walk as the Lua script above.
      let cursor = memGet(graceKey);
      for (let hop = 0; cursor && hop < 5; hop++) {
        if (memGet(rtKey(userId, cursor))) return { status: "grace", sessionId: cursor };
        cursor = memGet(rtGraceKey(userId, cursor));
      }
      return { status: "reused" };
    }
  );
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
  const key = rtKey(userId, sessionId);

  await tryRedis(
    async (client) => { await client.del(key); },
    () => memDel(key)
  );
}

export async function revokeAllRefreshSessions(userId: string): Promise<void> {
  const pattern = rtPattern(userId);

  await tryRedis(
    async (client) => {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await client.scan(cursor, "MATCH", pattern, "COUNT", 100);
        cursor = nextCursor;
        if (keys.length > 0) await client.del(...keys);
      } while (cursor !== "0");
    },
    () => {
      for (const key of memKeysForUser(userId)) {
        memDel(key);
      }
    }
  );
}
