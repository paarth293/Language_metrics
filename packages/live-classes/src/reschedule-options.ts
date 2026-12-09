/**
 * Which new start times a student may actually pick when moving a class.
 *
 * The reschedule rule is "within an hour either side of the time first
 * booked". Inside that window only the times the engine says are open and free
 * (counting the class's own current time as free) are offered, so the dialog
 * never shows a choice the server would then refuse.
 */
import { db } from "@repo/database";
import { fitsOpenTime } from "./availability";
import { loadAvailability, toEngineInput } from "./availability-data";
import { BookingError, RESCHEDULE_WINDOW_MINUTES } from "./booking";
import { isUuid } from "./ids";
import { addDaysToDateKey, localDateKey } from "./time-zone";

/** Step between offered times. */
export const RESCHEDULE_STEP_MINUTES = 15;

export async function listRescheduleOptions(
  input: { studentId: string; sessionId: string },
  now: Date = new Date()
): Promise<{ current: string; options: { startAt: string; endAt: string; offsetMinutes: number; available: boolean }[] }> {
  if (!isUuid(input.sessionId)) throw new BookingError("SESSION_NOT_FOUND", "Class session not found.", 404);
  const session = await db.classSession.findFirst({
    where: { id: input.sessionId, booking: { studentId: input.studentId } },
    select: { id: true, status: true, scheduledStart: true, scheduledEnd: true, originalStart: true, booking: { select: { teacherId: true } } },
  });
  if (!session) throw new BookingError("SESSION_NOT_FOUND", "Class session not found.", 404);
  if (session.status !== "SCHEDULED") {
    throw new BookingError("NOT_RESCHEDULABLE", "Only scheduled classes can be rescheduled.", 400);
  }
  const anchor = session.originalStart ?? session.scheduledStart;
  const durationMs = session.scheduledEnd.getTime() - session.scheduledStart.getTime();
  const day = localDateKey(anchor, "UTC");
  const loaded = await loadAvailability(db, session.booking.teacherId, {
    fromDate: addDaysToDateKey(day, -1),
    toDate: addDaysToDateKey(day, 1),
    now,
    excludeSessionId: session.id,
  });
  const engine = toEngineInput(loaded, now);

  const options: { startAt: string; endAt: string; offsetMinutes: number; available: boolean }[] = [];
  for (let off = -RESCHEDULE_WINDOW_MINUTES; off <= RESCHEDULE_WINDOW_MINUTES; off += RESCHEDULE_STEP_MINUTES) {
    const start = new Date(anchor.getTime() + off * 60_000);
    if (start.getTime() === session.scheduledStart.getTime()) continue; // "no change" is not a move
    options.push({
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + durationMs).toISOString(),
      offsetMinutes: off,
      available: start > now && fitsOpenTime(engine, start, Math.round(durationMs / 60_000)),
    });
  }
  return { current: session.scheduledStart.toISOString(), options };
}
