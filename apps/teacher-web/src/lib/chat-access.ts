import { isUuid } from "@repo/live-classes/ids";
import { prisma } from "@/lib/db";

/**
 * True when this student and teacher have at least one booking together (any
 * status), the same rule as student-web's `verifyTeacherRelationship` and the
 * thread lists, which only ever show booked counterparts. Without it, the
 * chat routes let any logged-in user read or post messages with any user id.
 *
 * student-web also looks the teacher profile up first; that is redundant here
 * because `Booking.studentId` / `Booking.teacherId` are foreign keys to the
 * two profiles, so a booking can only exist when both profiles do.
 *
 * Chat polls this route, so the check ran as a database round trip in front of
 * every poll. A booking is never removed once made (cancelling changes its
 * status, and any status counts), so a "yes" is remembered for a few minutes.
 * A "no" is never remembered: the first booking between two people has to open
 * the conversation immediately.
 */
const YES_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 5_000;

/** `studentId:teacherId` -> when the remembered "yes" expires. Oldest first. */
const knownBookings = new Map<string, number>();

function remember(key: string) {
  if (knownBookings.size >= MAX_ENTRIES) {
    const now = Date.now();
    for (const [k, expiresAt] of knownBookings) {
      if (expiresAt <= now) knownBookings.delete(k);
    }
    // Still full: every entry is live, so drop the oldest rather than grow.
    if (knownBookings.size >= MAX_ENTRIES) {
      const oldest = knownBookings.keys().next().value;
      if (oldest !== undefined) knownBookings.delete(oldest);
    }
  }
  knownBookings.set(key, Date.now() + YES_TTL_MS);
}

export async function hasBooking(studentId: string, teacherId: string): Promise<boolean> {
  // The counterpart id comes from the URL. A value that is not a UUID cannot
  // belong to anyone, and querying with it makes Prisma throw (a 500).
  if (!isUuid(studentId) || !isUuid(teacherId)) return false;
  const key = `${studentId}:${teacherId}`;
  const expiresAt = knownBookings.get(key);
  if (expiresAt !== undefined && expiresAt > Date.now()) return true;

  const booking = await prisma.booking.findFirst({
    where: { studentId, teacherId },
    select: { id: true },
  });
  if (!booking) {
    knownBookings.delete(key);
    return false;
  }
  remember(key);
  return true;
}

/** For tests. */
export function clearBookingAccessCache() {
  knownBookings.clear();
}
