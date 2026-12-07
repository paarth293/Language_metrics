import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deleteCacheKey, withCache } from "@/lib/api-cache";

/**
 * The currency a student has chosen to see prices in.
 *
 * Discover needs it before it can even build its cache key, so it used to
 * query the database on every request, cache hit or not: a round trip (about
 * 141 ms from India to the Tokyo database) in front of a response that was
 * otherwise served from Redis. It is cached per student for a minute, and the
 * profile update that changes it clears the entry; a change made elsewhere
 * (another app) shows up within the minute at worst.
 */
const TTL_MS = 60_000;
const DEFAULT_CURRENCY = "INR";

const currencyKey = (userId: string) => `student:currency:v1:${userId}`;

export async function getStudentCurrency(userId: string): Promise<string> {
  const res = await withCache(currencyKey(userId), TTL_MS, async () => {
    const student = await db.studentProfile.findUnique({
      where: { userId },
      select: { preferredCurrency: true },
    });
    return NextResponse.json({ currency: student?.preferredCurrency || DEFAULT_CURRENCY });
  });
  const body = (await res.json()) as { currency?: string };
  return body.currency || DEFAULT_CURRENCY;
}

/** Call after a student's preferred currency changes. */
export function invalidateStudentCurrency(userId: string): Promise<void> {
  return deleteCacheKey(currencyKey(userId));
}
