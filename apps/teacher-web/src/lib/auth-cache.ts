import { deleteCacheKey } from "@/lib/api-cache";

/** Cache key for GET /api/auth/me, scoped to one user. */
export const meCacheKey = (userId: string) => `auth:me:v1:${userId}`;

/**
 * Call after anything that changes what /api/auth/me reports for this user
 * (profile fields, onboarding, date of birth) so the next read is fresh
 * instead of being served from the 30s cache.
 */
export function invalidateMe(userId: string): Promise<void> {
  return deleteCacheKey(meCacheKey(userId));
}
