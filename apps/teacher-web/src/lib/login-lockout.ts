import { log } from "@repo/logger";
import { authRedis, redisCall } from "./auth-redis";

/**
 * Per-email login limit and temporary lockout (#35).
 *
 * The per-IP limit on the login route does nothing against credential
 * stuffing spread over many addresses, so one account can be guessed at
 * indefinitely. This counts *failures* per email and refuses further tries
 * once the limit is reached, the way admin login does
 * (apps/admin-panel/src/lib/auth-service.ts).
 *
 * A try is counted before the password is checked, in one Redis script, and
 * forgotten if the password turns out right. Counting afterwards would let any
 * number of parallel guesses through before the first one was recorded.
 *
 * If Redis is unavailable this throws AuthStoreUnavailableError (the route
 * answers 503) rather than allowing unlimited guesses.
 */
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

// KEYS: counter. ARGV: max, window ms. Returns 0 if the try was counted, or
// the ms left on the lockout.
const RESERVE_SCRIPT = `
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
if count >= tonumber(ARGV[1]) then
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl > 0 then return ttl end
  redis.call('DEL', KEYS[1])
end
-- Set the window on the first failure; later failures don't extend it.
if redis.call('INCR', KEYS[1]) == 1 then redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2])) end
return 0
`;

// Take back one counted try, keeping the window.
const RELEASE_SCRIPT = `
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
if count > 1 then redis.call('DECR', KEYS[1]) elseif count == 1 then redis.call('DEL', KEYS[1]) end
return 0
`;

/** Development-only fallback, used when no Redis is configured. */
const memory = new Map<string, { count: number; resetAt: number }>();

function keyFor(email: string): string {
  return `login-fail:${email.trim().toLowerCase()}`;
}

function memoryEntry(key: string, now: number) {
  const entry = memory.get(key);
  if (!entry || now > entry.resetAt) return null;
  return entry;
}

/**
 * Call before checking a password. Returns 0 when the try may go ahead, or the
 * seconds a locked-out caller should wait.
 */
export async function reserveLoginAttempt(email: string): Promise<number> {
  const key = keyFor(email);
  const redis = authRedis();
  if (!redis) {
    const now = Date.now();
    const entry = memoryEntry(key, now);
    if (entry && entry.count >= MAX_FAILED_LOGINS) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    if (entry) entry.count += 1;
    else memory.set(key, { count: 1, resetAt: now + LOCKOUT_MS });
    if (memory.size > 1000) for (const [k, v] of memory) if (now > v.resetAt) memory.delete(k);
    return 0;
  }
  const waitMs = (await redisCall(() =>
    redis.eval(RESERVE_SCRIPT, 1, key, MAX_FAILED_LOGINS, LOCKOUT_MS)
  )) as number;
  return waitMs > 0 ? Math.ceil(waitMs / 1000) : 0;
}

/** The try ended without a wrong password (e.g. a server error): don't count it. */
export async function releaseLoginAttempt(email: string): Promise<void> {
  const key = keyFor(email);
  try {
    const redis = authRedis();
    if (!redis) {
      const entry = memoryEntry(key, Date.now());
      if (entry && entry.count > 1) entry.count -= 1;
      else memory.delete(key);
      return;
    }
    await redisCall(() => redis.eval(RELEASE_SCRIPT, 1, key));
  } catch (err) {
    log.error("[login-lockout] could not release a login attempt", { error: err });
  }
}

/** Forget this email's failures after a successful login. */
export async function clearFailedLogins(email: string): Promise<void> {
  const key = keyFor(email);
  try {
    const redis = authRedis();
    if (!redis) {
      memory.delete(key);
      return;
    }
    await redisCall(() => redis.del(key));
  } catch (err) {
    log.error("[login-lockout] could not clear failed logins", { error: err });
  }
}
