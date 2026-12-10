/**
 * Redis access for authentication protections (rate limits, login lockout,
 * registration codes and proofs).
 *
 * Failure policy: fail closed. In production, if Redis is missing, errors or
 * does not answer in time, callers get AuthStoreUnavailableError and the route
 * answers 503. Nothing here silently carries on without protection.
 *
 * Outside production with no Redis, `authRedis()` returns null and callers use
 * an in-process store so local development works.
 */
import type Redis from "ioredis";
import { log } from "@repo/logger";
import { getRedisClient } from "./redis-client";

const REDIS_TIMEOUT_MS = 2_000;

export class AuthStoreUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("Authentication store is unavailable.", options);
    this.name = "AuthStoreUnavailableError";
  }
}

/** The shared client, or null when the development in-process store applies. */
export function authRedis(): Redis | null {
  const client = getRedisClient();
  if (client) return client;
  if (process.env.NODE_ENV === "production") {
    log.error("[auth-redis] REDIS_URL is not configured; refusing the request");
    throw new AuthStoreUnavailableError();
  }
  return null;
}

/** Run one Redis operation with a bounded wait. */
export async function redisCall<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis command timed out.")), REDIS_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    log.error("[auth-redis] Redis command failed", { error });
    throw new AuthStoreUnavailableError({ cause: error });
  } finally {
    clearTimeout(timer);
  }
}
