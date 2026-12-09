/**
 * What happens to a teacher's students when the teacher stops being APPROVED
 * (rejected, suspended or banned).
 *
 * New bookings are already refused for a teacher who is not APPROVED
 * (packages/live-classes/src/booking.ts), but bookings made before the status
 * change used to stay open: students had paid for classes nobody would teach.
 * Each open booking is now cancelled through `cancelBookingAndReturnCoins`,
 * the same path a student's own cancellation uses, so held coins go back
 * exactly once and completed sessions keep their settlement.
 *
 * Bookings are cancelled one at a time: each cancel is its own transaction
 * and the serverless pool is one connection (packages/database/src/index.ts).
 * A failure leaves that booking open and is reported; calling this again
 * (suspending again) retries only what is still open, because a cancelled
 * booking no longer matches.
 */
import { db } from "@repo/database";
import { BookingNotCancellableError, cancelBookingAndReturnCoins } from "@repo/live-classes";
import { log } from "@repo/logger";

export interface TeacherBookingCleanup {
  /** Bookings cancelled by this call. */
  cancelled: number;
  /** Coins returned to students by this call. */
  refundedCoins: number;
  /** Ids of bookings that could not be cancelled and are still open. */
  failed: string[];
}

export const TEACHER_UNAVAILABLE_REASON = "Teacher no longer available";

export async function cancelOpenBookingsForTeacher(teacherId: string): Promise<TeacherBookingCleanup> {
  const open = await db.booking.findMany({
    where: { teacherId, status: { in: ["PENDING", "CONFIRMED"] } },
    select: { id: true, studentId: true, teacher: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });

  const result: TeacherBookingCleanup = { cancelled: 0, refundedCoins: 0, failed: [] };

  for (const booking of open) {
    let returnedCoins: number;
    try {
      ({ returnedCoins } = await cancelBookingAndReturnCoins(booking.id, TEACHER_UNAVAILABLE_REASON));
    } catch (err) {
      // Cancelled or completed in the meantime: nothing left to do for it.
      if (err instanceof BookingNotCancellableError) continue;
      log.error("teacher deactivation: booking cancel failed", { teacherId, bookingId: booking.id, error: err });
      result.failed.push(booking.id);
      continue;
    }

    result.cancelled += 1;
    result.refundedCoins += returnedCoins;

    // The money is already back; a lost notification must not undo or block that.
    await db.notification
      .create({
        data: {
          userId: booking.studentId,
          type: "BOOKING_UPDATE",
          title: "Your class was cancelled",
          message: studentMessage(booking.teacher?.name ?? null, returnedCoins),
        },
      })
      .catch((error: unknown) => {
        log.warn("teacher deactivation: student notification failed", { bookingId: booking.id, error });
      });
  }

  return result;
}

/** The student is told what happened to their class and their coins, never why the teacher left. */
export function studentMessage(teacherName: string | null, returnedCoins: number): string {
  const who = teacherName ? `${teacherName} is` : "Your teacher is";
  const coins = returnedCoins > 0 ? ` ${returnedCoins} coins have been returned to your wallet.` : "";
  return `${who} no longer available, so your upcoming class was cancelled.${coins} You can book another teacher at any time.`;
}

/** Message for the admin when some bookings are still open after a status change. */
export function cleanupFailureMessage(failed: number): string {
  return `The teacher's status was changed, but ${failed} booking${failed === 1 ? "" : "s"} could not be cancelled and refunded. Apply the action again to retry.`;
}
