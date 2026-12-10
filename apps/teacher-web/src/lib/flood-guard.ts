/**
 * Coarse flood protection for API routes, applied in proxy.ts.
 *
 * This is not an authentication control: the auth endpoints have their own
 * Redis limits (lib/auth-limits.ts) and are skipped here. It only stops one
 * source from hammering an instance, so it counts in memory, per instance,
 * and adds no network round trip to every request.
 *
 * Signed-in requests are counted per user, so a whole college behind one
 * address does not share one allowance.
 */
import { floodLimits } from "./auth-limits";

const WINDOW_MS = 60_000;
const windows = new Map<string, { count: number; resetAt: number }>();

/** Paths with their own per-IP limit in the route. */
const SELF_LIMITED = new Set([
  "/api/auth/login",
  "/api/auth/register/student",
  "/api/auth/register/teacher",
  "/api/auth/check-email",
  "/api/auth/send-registration-otp",
  "/api/auth/verify-registration-otp",
  "/api/auth/send-otp",
  "/api/auth/verify-otp",
  "/api/auth/resend-verification",
  "/api/auth/forgot-password/send-otp",
  "/api/auth/forgot-password/verify-otp",
]);

export function hasOwnLimit(pathname: string, method: string): boolean {
  // verify-email is limited for POST (codes) but not for GET (emailed links).
  if (pathname === "/api/auth/verify-email") return method === "POST";
  return SELF_LIMITED.has(pathname);
}

/** True when this caller has used up the minute's allowance. */
export function isFlooding(caller: { userId: string } | { ip: string }): boolean {
  const [key, max] =
    "userId" in caller
      ? [`user:${caller.userId}`, floodLimits.perUser()]
      : [`ip:${caller.ip}`, floodLimits.perIp()];
  const now = Date.now();

  if (windows.size > 5_000) {
    for (const [k, v] of windows) if (now > v.resetAt) windows.delete(k);
  }

  const entry = windows.get(key);
  if (!entry || now > entry.resetAt) {
    windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  // Rejected requests are not counted.
  if (entry.count >= max) return true;
  entry.count += 1;
  return false;
}
