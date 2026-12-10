/**
 * Keeping a booking's status in step with its sessions.
 *
 * The student's class lists are split on `Booking.status`, but a teacher or an
 * admin cancels a `ClassSession`. Without the two functions below the booking
 * stays CONFIRMED and the cancelled class keeps showing as upcoming.
 */

import type { Prisma, Tx } from "@repo/database";

/**
 * Close a booking once none of its sessions can still take place: CANCELLED if
 * nothing was ever taught, COMPLETED if some of it was.
 *
 * Call it in the same transaction that cancels a session. It moves no coins.
 * A booking with another session still to come, or already closed, is left
 * alone.
 */
export async function closeBookingIfNoSessionsLeft(bookingId: string, tx: Tx): Promise<void> {
  const sessions = await tx.classSession.findMany({
    where: { bookingId },
    select: { status: true },
  });
  if (sessions.length === 0) return;
  if (sessions.some((s) => s.status === "SCHEDULED" || s.status === "ONGOING")) return;

  await tx.booking.updateMany({
    where: { id: bookingId, status: { in: ["PENDING", "CONFIRMED"] } },
    data: { status: sessions.some((s) => s.status === "COMPLETED") ? "COMPLETED" : "CANCELLED" },
  });
}

/**
 * List filters. They also catch bookings whose sessions were all cancelled
 * before `closeBookingIfNoSessionsLeft` existed, so those rows are still
 * CONFIRMED or PENDING in the database.
 */
export const cancelledBookingWhere: Prisma.BookingWhereInput = {
  OR: [
    { status: "CANCELLED" },
    {
      status: { in: ["PENDING", "CONFIRMED"] },
      // `some: {}` because `every` is vacuously true for a booking with no sessions.
      sessions: { some: {}, every: { status: "CANCELLED" } },
    },
  ],
};

/** For the upcoming and past lists: drops bookings with every session cancelled. */
export const notCalledOffBookingWhere: Prisma.BookingWhereInput = {
  OR: [
    { status: "COMPLETED" },
    { sessions: { none: {} } },
    { sessions: { some: { status: { not: "CANCELLED" } } } },
  ],
};

/** The status to report for a booking, matching the filters above. */
export function effectiveBookingStatus<S extends string>(
  status: S,
  sessions: { status: string }[]
): S | "CANCELLED" {
  const open = status === "PENDING" || status === "CONFIRMED";
  const calledOff = sessions.length > 0 && sessions.every((s) => s.status === "CANCELLED");
  return open && calledOff ? "CANCELLED" : status;
}
