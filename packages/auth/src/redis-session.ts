/**
 * @repo/auth — Redis-backed refresh token session store
 *
 * Refresh tokens are stored in Redis using this key pattern:
 *   rt:{userId}:{sessionId}  →  1  (with TTL = REFRESH_TTL_SECONDS)
 *
 * On rotation:
 *  1. Old key is deleted immediately (reuse = theft detection).
 *  2. New sessionId is generated, new key is set.
 *
 * On logout:
 *  - Single key deleted (single-device logout).
 *  - Or pattern-scan + delete all rt:{userId}:* (logout all devices).
 */

import Redis from "ioredis";
import { log } from "@repo/logger";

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
local rotatedTo = redis.call("GET", KEYS[3])
if rotatedTo then
  if redis.call("EXISTS", ARGV[5] .. rotatedTo) == 1 then
    return {"GRACE", rotatedTo}
  end
end
return {"NONE", ""}
`;

export type RotateRefreshResult =
  | { status: "rotated" | "grace"; sessionId: string }
  | { status: "reused" };

let _client: Redis | null = null;

function getClient(): Redis {
  if (!_client) {
    const url = process.env.REDIS_URL;
    if (!url) {
      throw new Error(
        "REDIS_URL is not set. Redis is required for refresh token storage."
      );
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
      log.error("[Redis] Connection error", { error: err });
    });
  }
  return _client;
}

/** Key for a specific refresh token session */
function rtKey(userId: string, sessionId: string) {
  return `rt:${userId}:${sessionId}`;
}

function rtGraceKey(userId: string, sessionId: string) {
  return `rt:${userId}:grace_${sessionId}`;
}

/** Key pattern for all sessions belonging to a user */
function rtPattern(userId: string) {
  return `rt:${userId}:*`;
}

/**
 * Store a refresh token session.
 * Returns the sessionId that was stored.
 */
export async function storeRefreshSession(
  userId: string,
  sessionId: string,
  meta?: { ip?: string; ua?: string }
): Promise<void> {
  const client = getClient();
  const value = JSON.stringify({ userId, ...meta, createdAt: Date.now() });
  await client.set(rtKey(userId, sessionId), value, "EX", REFRESH_TTL_SECONDS);
}

/**
 * Verify a refresh token session.
 * Returns the stored metadata if valid, null otherwise.
 */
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

/**
 * Rotate a refresh token session.
 * Claims the old sessionId with GETDEL and only then stores the new one.
 * Returns false if the old session did not exist (theft detection).
 *
 * A pipeline was wrong here (#40): its SET ran whatever the DEL returned, so a
 * replayed or stolen refresh token still minted a usable new session even
 * though this returned false. GETDEL makes the claim the decision — two
 * concurrent uses of one token race, and exactly one wins.
 */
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

/**
 * Revoke a single refresh token session (single-device logout).
 */
export async function revokeRefreshSession(
  userId: string,
  sessionId: string
): Promise<void> {
  const client = getClient();
  await client.del(rtKey(userId, sessionId));
}

/**
 * Revoke ALL refresh token sessions for a user (logout all devices).
 * Uses SCAN to avoid blocking Redis with KEYS.
 */
export async function revokeAllRefreshSessions(userId: string): Promise<void> {
  const client = getClient();
  const pattern = rtPattern(userId);
  let cursor = "0";
  do {
    const [nextCursor, keys] = await client.scan(
      cursor,
      "MATCH",
      pattern,
      "COUNT",
      100
    );
    cursor = nextCursor;
    if (keys.length > 0) {
      await client.del(...keys);
    }
  } while (cursor !== "0");
}
