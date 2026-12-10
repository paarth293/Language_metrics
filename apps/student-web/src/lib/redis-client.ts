/**
 * src/lib/redis-client.ts — Shared Redis client singleton
 *
 * Provides a single reusable ioredis client for OTP rate limiting,
 * attempt tracking, and cooldown keys. Other modules (redis-session.ts,
 * rate-limit.ts) maintain their own clients for now — this can be
 * consolidated later if desired.
 *
 * Behaviour:
 *  - Lazy-creates on first call to getRedisClient().
 *  - Logs connection errors but never crashes the process.
 *  - Returns null (instead of throwing) if REDIS_URL is not set,
 *    so callers can degrade gracefully.
 */

import Redis from "ioredis";
import { log } from "@repo/logger";
import { reportOpsAlert } from "@repo/logger/ops-alert";

let _client: Redis | null = null;
let _initialised = false;

/**
 * Returns a connected ioredis client, or `null` if REDIS_URL is missing.
 * Safe to call repeatedly — always returns the same instance.
 */
export function getRedisClient(): Redis | null {
  if (_initialised) return _client;
  _initialised = true;

  const url = process.env.REDIS_URL;
  if (!url) {
    log.warn("[Redis] REDIS_URL is not set — OTP rate limiting will be disabled.");
    return null;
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

  _client.on("connect", () => {
    log.info("[Redis] Connected successfully.");
  });

  _client.on("error", (err) => {
    log.error("[Redis] Connection error", { error: err.message });
    void reportOpsAlert("redis_error", { scope: "student-web redis-client", reason: "Redis connection error.", error: err.message });
  });

  return _client;
}
