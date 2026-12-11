/**
 * Booking rules — price, availability, and the teacher's calendar.
 *
 * student-web and teacher-web each had their own copy of the booking route and
 * the copies had drifted: one checked availability and overlaps, the other
 * checked neither. The rules now live here once and both routes call them.
 *
 * ── Time zones ─────────────────────────────────────────────────────────────
 *
 * AvailabilitySlot times are wall-clock times in the TEACHER's zone, because
 * that is how the availability editor shows them. A booking instant is UTC.
 * Every comparison converts the instant into the teacher's zone first;
 * comparing UTC hours against local "09:00" rejected valid slots for anyone
 * not on UTC and put slots near midnight on the wrong day.
 *
 * ── Double booking ─────────────────────────────────────────────────────────
 *
 * "Is the teacher free?" followed by "create the session" is a read-then-write
 * race under READ COMMITTED. Every write to a teacher's calendar first takes
 * a transaction-scoped advisory lock on that teacher, so those writes run one
 * at a time per teacher and the overlap check cannot be stale.
 */
import { InsufficientCoinsError, db, getCoinBalance, type Tx } from "@repo/database";
import { PLATFORM_COMMISSION_PCT, splitRevenue } from "@repo/api-contracts";
import { convertMinorUnitsSafe } from "@repo/currency";
import { describeClassTime, participantZones } from "./class-time";
import { DEMO_CLASS_COINS, DEMO_CLASS_MINUTES, assertDemoAvailable } from "./demo";
import { isUuid } from "./ids";
import { holdCoinsForSession } from "./settlement";
import { findBookableSlot, fitsOpenTime, generateSlots, type SchedulePreferences } from "./availability";
import { classMinutesFor, loadAvailability, toEngineInput } from "./availability-data";
import {
  isOverlapViolation,
  mirrorConfirmedSlot,
  recordScheduleEvent,
  expireLapsedHolds,
} from "./slot-ledger";
import { addDaysToDateKey, localDateKey, resolveTeacherTimeZone, toMinutes, wallClock, zonedToUtc } from "./time-zone";

export { DEFAULT_TEACHER_TIME_ZONE, isValidTimeZone, resolveTeacherTimeZone } from "./time-zone";

export const MIN_CLASS_MINUTES = 15;
export const MAX_CLASS_MINUTES = 180;
export const DEFAULT_CLASS_MINUTES = 60;
/** A class can be moved at most this far from the time it was first booked. */
export const RESCHEDULE_WINDOW_MINUTES = 60;

const COMMISSION_PCT = PLATFORM_COMMISSION_PCT;

export class BookingError extends Error {
  constructor(
    readonly code:
      | "TEACHER_NOT_AVAILABLE"
      | "INVALID_RATE"
      | "INVALID_SLOT"
      | "SLOT_REQUIRED"
      | "SLOT_TAKEN"
      | "SESSION_NOT_FOUND"
      | "NOT_RESCHEDULABLE"
      | "PRICE_UNAVAILABLE"
      | "RESERVATION_NOT_FOUND"
      | "RESERVATION_EXPIRED"
      | "IDEMPOTENCY_CONFLICT"
      | "TOO_MANY_HOLDS",
    message: string,
    readonly httpStatus: number
  ) {
    super(message);
    this.name = "BookingError";
  }
}

// ── Weekly availability (legacy helpers; the slot engine is availability.ts) ──

export interface WeeklySlot {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

/** Does [start, start + duration) sit inside one of the teacher's weekly slots? */
export function fitsAvailability(
  start: Date,
  durationMinutes: number,
  slots: WeeklySlot[],
  timeZone: string
): boolean {
  const w = wallClock(start, timeZone);
  const end = w.minutes + durationMinutes;
  return slots.some(
    (a) => a.dayOfWeek === w.dayOfWeek && w.minutes >= toMinutes(a.startTime) && end <= toMinutes(a.endTime)
  );
}

/** The earliest slot start after `from` that fits `durationMinutes`, or null. */
export function nextAvailableStart(
  slots: WeeklySlot[],
  timeZone: string,
  durationMinutes: number,
  from: Date
): Date | null {
  const today = wallClock(from, timeZone);
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const starts = slots
      .filter((a) => a.dayOfWeek === date.getUTCDay())
      .filter((a) => toMinutes(a.startTime) + durationMinutes <= toMinutes(a.endTime))
      .map((a) => toMinutes(a.startTime))
      .sort((a, b) => a - b);
    for (const minutes of starts) {
      const instant = zonedToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), minutes, timeZone);
      if (instant > from) return instant;
    }
  }
  return null;
}

// ── Price ──────────────────────────────────────────────────────────────────

/** Length of a booked class. Demos are fixed; otherwise the client may choose. */
export function normaliseDuration(requested: unknown, isDemo: boolean): number {
  if (isDemo) return DEMO_CLASS_MINUTES;
  if (typeof requested !== "number" || !Number.isFinite(requested)) return DEFAULT_CLASS_MINUTES;
  if (requested < MIN_CLASS_MINUTES || requested > MAX_CLASS_MINUTES) return DEFAULT_CLASS_MINUTES;
  return Math.round(requested);
}

/** 1 coin = ₹1 = 100 paise (see COIN_VALUE_INR in @repo/api-contracts). */
const PAISE_PER_COIN = 100;

/**
 * A teacher's rate in paise of INR — the unit coins are pegged to.
 *
 * `TeacherRate.amount` is minor units of the teacher's own currency (the
 * rate form saves ₹212 as 21200). Charging that number as coins billed every
 * class 100× its listed price.
 */
export async function rateInInrPaise(rate: { amount: number; currency: string }): Promise<number> {
  const converted = await convertMinorUnitsSafe(rate.amount, rate.currency, "INR");
  if (converted.currency !== "INR") {
    throw new BookingError(
      "PRICE_UNAVAILABLE",
      "This teacher's price can't be converted right now. Please try again shortly.",
      503
    );
  }
  return converted.amount;
}

/**
 * Coins to hold for a class. `rate.amount` is in paise of INR — run a foreign
 * currency rate through {@link rateInInrPaise} first. An hourly rate scales
 * with length — holding one hour's price for a three-hour class capped the
 * charge at a third of it. A course rate is a fixed price.
 */
export function classPrice(
  rate: { type: "HOURLY" | "COURSE"; amount: number } | null,
  durationMinutes: number
): number {
  if (!rate) return DEMO_CLASS_COINS;
  if (rate.type === "HOURLY") {
    return Math.max(1, Math.round((rate.amount * durationMinutes) / 60 / PAISE_PER_COIN));
  }
  return Math.max(1, Math.round(rate.amount / PAISE_PER_COIN));
}

// ── Calendar ───────────────────────────────────────────────────────────────

/** What a student is told when a slot is gone, whichever check noticed. */
export const SLOT_GONE_MESSAGE = "This slot is no longer available. Please select another time.";

/** Serialise writes to one teacher's calendar until the transaction ends. */
export async function lockTeacherCalendar(tx: Tx, teacherId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`teacher-calendar:${teacherId}`}))`;
}

/**
 * Call with the calendar lock held. A class, or a live hold belonging to
 * someone else, that overlaps [start, end) means the teacher is not free.
 */
export async function assertTeacherFree(
  tx: Tx,
  teacherId: string,
  start: Date,
  end: Date,
  excludeSessionId?: string,
  excludeReservationId?: string,
  now: Date = new Date()
): Promise<void> {
  const clash = await tx.classSession.findFirst({
    where: {
      ...(excludeSessionId ? { id: { not: excludeSessionId } } : {}),
      booking: { teacherId },
      status: { notIn: ["CANCELLED", "COMPLETED"] },
      scheduledStart: { lt: end },
      scheduledEnd: { gt: start },
    },
    select: { id: true },
  });
  if (clash) throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);

  const hold = await tx.slotReservation.findFirst({
    where: {
      teacherId,
      status: "HELD",
      expiresAt: { gt: now },
      ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
      startAt: { lt: end },
      endAt: { gt: start },
    },
    select: { id: true },
  });
  if (hold) throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
}

// ── Booking ────────────────────────────────────────────────────────────────

export interface BookClassInput {
  studentId: string;
  teacherId: string;
  /** null books the teacher's demo class. */
  rateId: string | null;
  /**
   * Ignored. The class length is the teacher's setting (or the fixed demo
   * length); a client-supplied length is not trusted. Kept so older callers
   * still type-check.
   */
  durationMinutes?: unknown;
  /** Explicit start. Omitted: the teacher's next free slot. */
  slotStart?: Date;
  /** Confirm this HELD reservation instead of booking in one step. */
  reservationId?: string;
  studentTimeZone?: string | null;
}

export interface BookedClass {
  booking: { id: string; type: "DEMO" | "HOURLY" | "COURSE"; status: string; amountPaid: number; createdAt: Date };
  session: { id: string; scheduledStart: Date; scheduledEnd: Date };
  price: number;
  isDemo: boolean;
  teacherName: string;
  reservationId: string;
}

function localRange(start: Date, timeZone: string) {
  const date = localDateKey(start, timeZone);
  return { fromDate: addDaysToDateKey(date, -1), toDate: addDaysToDateKey(date, 1) };
}

/**
 * Book a class: booking, session, coin hold and ledger entry commit together
 * or not at all.
 *
 * Under the teacher's calendar lock the slot is re-checked by the availability
 * engine against FRESH data (so a teacher who blocked the day after the
 * student picked it, or another student's booking, is seen), and the ledger's
 * exclusion constraint is the last line of defence.
 *
 * Throws BookingError, InsufficientCoinsError or DemoAlreadyUsedError.
 */
export async function bookClass(input: BookClassInput, now: Date = new Date()): Promise<BookedClass> {
  const { studentId, teacherId, rateId } = input;
  // Both ids are @db.Uuid; a malformed one would make Prisma throw (a 500)
  // where the honest answer is "no such teacher" or "no such rate".
  if (!isUuid(teacherId)) {
    throw new BookingError("TEACHER_NOT_AVAILABLE", "Teacher not found or not available", 404);
  }
  if (rateId !== null && !isUuid(rateId)) {
    throw new BookingError("INVALID_RATE", "Invalid rate selected", 400);
  }
  const isDemo = rateId === null;

  // Pre-flight, outside the transaction: everything that can fail fast
  // without holding the teacher's lock.
  const probeStart = input.slotStart && !Number.isNaN(input.slotStart.getTime()) ? input.slotStart : now;
  const probeDate = localDateKey(probeStart, "UTC");
  const pre = await loadAvailability(db, teacherId, {
    fromDate: addDaysToDateKey(probeDate, -1),
    // Looking for "the next free slot" needs every exception up to the horizon.
    toDate: addDaysToDateKey(probeDate, input.slotStart ? 1 : 61),
    now,
  });
  if (!pre.teacherFound || pre.status !== "APPROVED") {
    throw new BookingError("TEACHER_NOT_AVAILABLE", "Teacher not found or not available", 404);
  }
  const rate = rateId ? pre.rates.find((r) => r.id === rateId) : null;
  if (rateId && !rate) throw new BookingError("INVALID_RATE", "Invalid rate selected", 400);

  const durationMinutes = classMinutesFor(isDemo, pre.preferences);
  const price = classPrice(
    rate ? { type: rate.type, amount: await rateInInrPaise(rate) } : null,
    durationMinutes
  );
  const bookingType: "DEMO" | "HOURLY" | "COURSE" = rate ? rate.type : "DEMO";
  const timeZone = pre.timeZone;

  let start: Date;
  if (input.slotStart) {
    if (Number.isNaN(input.slotStart.getTime()) || input.slotStart <= now) {
      throw new BookingError("INVALID_SLOT", "The selected time must be in the future.", 400);
    }
    start = input.slotStart;
  } else {
    const today = localDateKey(now, timeZone);
    const next = generateSlots(toEngineInput(pre, now), {
      fromDate: today,
      toDate: addDaysToDateKey(today, Math.min(pre.preferences.maxAdvanceDays, 60)),
      durationMinutes,
    })[0];
    if (!next) {
      throw new BookingError(
        "SLOT_REQUIRED",
        "This teacher has no open slots right now. Please check back later.",
        400
      );
    }
    start = next.startAt;
  }
  const end = new Date(start.getTime() + durationMinutes * 60_000);

  // Fail fast with a clear message. The authoritative check is the hold's
  // conditional UPDATE inside the transaction.
  const balance = await getCoinBalance(studentId);
  if (balance.balance < price) throw new InsufficientCoinsError(price, balance.balance);

  const split = splitRevenue(price, COMMISSION_PCT);
  // Each side reads the class time in their own zone.
  const zones = await participantZones(studentId, teacherId, input.studentTimeZone);
  const whenForStudent = describeClassTime(start, zones.student);
  const whenForTeacher = describeClassTime(start, zones.teacher);

  try {
    const { booking, session, reservationId } = await db.$transaction(
      async (tx) => {
        await lockTeacherCalendar(tx, teacherId);
        await expireLapsedHolds(tx, teacherId, now);

        // The reservation being confirmed must still be this student's, live and
        // for exactly this slot. Re-read under the lock: it may have expired, been
        // released, or already confirmed by a concurrent request.
        if (input.reservationId) {
          const held = await tx.slotReservation.findUnique({ where: { id: input.reservationId } });
          if (!held || held.studentId !== studentId || held.teacherId !== teacherId) {
            throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
          }
          if (held.status !== "HELD" || held.expiresAt <= now) {
            throw new BookingError(
              "RESERVATION_EXPIRED",
              "Your hold on this slot has expired. Please select the time again.",
              409
            );
          }
          if (held.startAt.getTime() !== start.getTime()) {
            throw new BookingError("INVALID_SLOT", "The reservation is for a different time.", 400);
          }
        }

        // Fresh read inside the lock, leaving out the caller's own hold.
        const fresh = await loadAvailability(tx, teacherId, {
          ...localRange(start, timeZone),
          now,
          excludeReservationId: input.reservationId,
        });
        const engineInput = toEngineInput(fresh, now);
        if (!findBookableSlot(engineInput, start, durationMinutes)) {
          throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
        }

        if (isDemo) await assertDemoAvailable(tx, studentId, teacherId);
        await assertTeacherFree(tx, teacherId, start, end, undefined, input.reservationId, now);

        const booking = await tx.booking.create({
          data: {
            studentId,
            teacherId,
            type: bookingType,
            status: "CONFIRMED",
            amountPaid: price,
            commissionPct: split.commissionPct,
            commissionAmount: split.commission,
            teacherEarnings: split.teacher,
          },
        });
        const session = await tx.classSession.create({
          data: { bookingId: booking.id, scheduledStart: start, scheduledEnd: end, status: "SCHEDULED" },
        });

        // Inside the transaction: settlement and cancellation read "no billing
        // row" as a legacy, already-paid booking, so one must never be created
        // without the other. Insufficient coins here rolls the booking back and
        // leaves the reservation HELD, so the student can top up and retry.
        await holdCoinsForSession(
          { classSessionId: session.id, studentId, teacherId, heldCoins: price, durationMinutes },
          tx
        );

        const reservationId = await mirrorConfirmedSlot(
          tx,
          {
            teacherId,
            studentId,
            start,
            end,
            bookingType,
            rateId,
            durationMinutes,
            coins: price,
            bookingId: booking.id,
            sessionId: session.id,
            studentTimeZone: input.studentTimeZone,
            reservationId: input.reservationId,
          },
          now
        );
        await recordScheduleEvent(tx, {
          kind: "CONFIRMED",
          teacherId,
          studentId,
          reservationId,
          bookingId: booking.id,
          sessionId: session.id,
          toStart: start,
          actor: "STUDENT",
        });
        // The student's confirmation and the teacher's heads-up commit with the booking.
        await tx.notification.createMany({
          data: [
            {
              userId: studentId,
              type: "BOOKING_UPDATE",
              title: "Class confirmed",
              message: `Your ${isDemo ? "demo class" : "class"} with ${pre.name ?? "your teacher"} is booked for ${whenForStudent}.`,
            },
            {
              userId: teacherId,
              type: "BOOKING_UPDATE",
              title: "New class booked",
              message: `A student booked a ${isDemo ? "demo class" : "class"} with you for ${whenForTeacher}.`,
            },
          ],
        });

        return { booking, session, reservationId };
      },
      { timeout: 15_000 }
    );

    return { booking, session, price, isDemo, teacherName: pre.name ?? "", reservationId };
  } catch (error) {
    // Postgres refused an overlapping active range: someone else got there first.
    if (isOverlapViolation(error)) throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
    throw error;
  }
}

// ── Rescheduling ───────────────────────────────────────────────────────────

/**
 * Move a student's scheduled class. The window is measured from the time the
 * class was first booked, so repeated reschedules cannot walk it anywhere.
 * The new time must be a slot the availability engine offers, with the class's
 * own current time counted as free; the old time is released in the same
 * transaction that claims the new one.
 */
export async function rescheduleClass(
  input: { studentId: string; sessionId: string; newStart: Date },
  now: Date = new Date()
) {
  const { studentId, sessionId, newStart } = input;
  if (!isUuid(sessionId)) throw new BookingError("SESSION_NOT_FOUND", "Class session not found.", 404);
  if (Number.isNaN(newStart.getTime()) || newStart <= now) {
    throw new BookingError("INVALID_SLOT", "The selected time must be in the future.", 400);
  }

  const owner = await db.classSession.findFirst({
    where: { id: sessionId, booking: { studentId } },
    select: { booking: { select: { teacherId: true } } },
  });
  if (!owner) throw new BookingError("SESSION_NOT_FOUND", "Class session not found.", 404);
  const teacherId = owner.booking.teacherId;
  const zones = await participantZones(studentId, teacherId);

  try {
    return await db.$transaction(async (tx) => {
      await lockTeacherCalendar(tx, teacherId);
      await expireLapsedHolds(tx, teacherId, now);

      // Re-read under the lock: a concurrent reschedule or cancel may have
      // changed it since.
      const session = await tx.classSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: { booking: { select: { id: true, type: true, teacherId: true } } },
      });
      if (session.status !== "SCHEDULED") {
        throw new BookingError("NOT_RESCHEDULABLE", "Only scheduled classes can be rescheduled.", 400);
      }

      const anchor = session.originalStart ?? session.scheduledStart;
      if (Math.abs(newStart.getTime() - anchor.getTime()) > RESCHEDULE_WINDOW_MINUTES * 60_000) {
        throw new BookingError(
          "INVALID_SLOT",
          "You can only reschedule within a 1-hour window (before or after) of the original time.",
          400
        );
      }

      const durationMinutes = Math.round(
        (session.scheduledEnd.getTime() - session.scheduledStart.getTime()) / 60_000
      );
      const newEnd = new Date(newStart.getTime() + durationMinutes * 60_000);

      const fresh = await loadAvailability(tx, teacherId, {
        fromDate: addDaysToDateKey(localDateKey(newStart, "UTC"), -1),
        toDate: addDaysToDateKey(localDateKey(newStart, "UTC"), 1),
        now,
        excludeSessionId: session.id,
      });
      // Someone else's class or hold there is "taken"; anything else that rules
      // the time out (closed hours, a blocked day, notice, buffer) is "unavailable".
      await assertTeacherFree(tx, teacherId, newStart, newEnd, session.id, undefined, now);
      // A move is not a new booking: it is judged by whether the time is open
      // and free, not by whether it sits on the slot grid.
      if (!fitsOpenTime(toEngineInput(fresh, now), newStart, durationMinutes)) {
        throw new BookingError("INVALID_SLOT", "The selected time is not available for this teacher.", 400);
      }

      const updated = await tx.classSession.update({
        where: { id: session.id },
        data: { scheduledStart: newStart, scheduledEnd: newEnd, originalStart: anchor },
      });

      // Claim the new range and give back the old one in one statement: the
      // reservation row moves, so there is never a moment both are held.
      const moved = await tx.slotReservation.updateMany({
        where: { sessionId: session.id, status: "CONFIRMED" },
        data: { startAt: newStart, endAt: newEnd },
      });
      if (moved.count === 0) {
        // A class booked before the ledger existed has no row yet.
        await mirrorConfirmedSlot(
          tx,
          {
            teacherId,
            studentId,
            start: newStart,
            end: newEnd,
            bookingType: session.booking.type,
            rateId: null,
            durationMinutes,
            coins: 0,
            bookingId: session.booking.id,
            sessionId: session.id,
          },
          now
        );
      }
      await recordScheduleEvent(tx, {
        kind: "RESCHEDULED",
        teacherId,
        studentId,
        bookingId: session.booking.id,
        sessionId: session.id,
        fromStart: session.scheduledStart,
        toStart: newStart,
        actor: "STUDENT",
      });
      await tx.notification.create({
        data: {
          userId: teacherId,
          type: "BOOKING_UPDATE",
          title: "Class rescheduled",
          message: `A student moved a class from ${describeClassTime(session.scheduledStart, zones.teacher)} to ${describeClassTime(newStart, zones.teacher)}.`,
        },
      });
      return updated;
    });
  } catch (error) {
    if (isOverlapViolation(error)) throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
    throw error;
  }
}

export type { SchedulePreferences };
