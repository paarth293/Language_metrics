/**
 * Temporary slot reservations: the step between "I like this slot" and
 * "I have paid for it".
 *
 *   reserveSlot        HELD for RESERVATION_HOLD_MINUTES; the slot vanishes
 *                      for everyone else immediately.
 *   confirmReservation pays (coins held from the wallet) and books, atomically
 *                      — see bookClass. Replaying it returns the same booking.
 *   releaseReservation the student walks away; the slot comes back.
 *   sweepLapsedReservations  cron: expire holds nobody finished.
 *
 * Idempotency: (studentId, idempotencyKey) is unique. Repeating a reserve
 * request with the same key returns the same reservation; repeating a confirm
 * returns the same booking and moves no coins a second time.
 */
import { db } from "@repo/database";
import { findBookableSlot } from "./availability";
import { classMinutesFor, loadAvailability, toEngineInput } from "./availability-data";
import { BookingError, SLOT_GONE_MESSAGE, assertTeacherFree, bookClass, lockTeacherCalendar } from "./booking";
import { hasUsedDemo, DemoAlreadyUsedError } from "./demo";
import { isUuid } from "./ids";
import { quoteClassOption } from "./slot-search";
import {
  MAX_ACTIVE_HOLDS_PER_STUDENT,
  RESERVATION_HOLD_MINUTES,
  expireLapsedHolds,
  isOverlapViolation,
  recordScheduleEvent,
} from "./slot-ledger";
import { addDaysToDateKey, isValidTimeZone, localDateKey } from "./time-zone";

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

export interface ReservationView {
  id: string;
  status: "HELD" | "CONFIRMED" | "RELEASED" | "EXPIRED";
  teacherId: string;
  teacherName: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  bookingType: "DEMO" | "HOURLY" | "COURSE";
  rateId: string | null;
  /** Coins that will be held (or were held) for the class. */
  coins: number;
  expiresAt: string;
  bookingId: string | null;
  sessionId: string | null;
}

type Row = NonNullable<Awaited<ReturnType<typeof readRow>>>;

function readRow(id: string) {
  return db.slotReservation.findUnique({
    where: { id },
    include: { teacher: { select: { name: true } } },
  });
}

function view(r: Row): ReservationView {
  return {
    id: r.id,
    status: r.status,
    teacherId: r.teacherId,
    teacherName: r.teacher.name,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    durationMinutes: r.durationMinutes,
    bookingType: r.bookingType,
    rateId: r.rateId,
    coins: r.quotedCoins,
    expiresAt: r.expiresAt.toISOString(),
    bookingId: r.bookingId,
    sessionId: r.sessionId,
  };
}

export interface ReserveInput {
  studentId: string;
  teacherId: string;
  /** null reserves the demo class. */
  rateId: string | null;
  slotStart: Date;
  studentTimeZone: string;
  idempotencyKey: string;
}

export function isValidIdempotencyKey(key: unknown): key is string {
  return typeof key === "string" && KEY_PATTERN.test(key);
}

function sameRequest(r: Row, input: ReserveInput): boolean {
  return (
    r.teacherId === input.teacherId &&
    r.rateId === input.rateId &&
    r.startAt.getTime() === input.slotStart.getTime()
  );
}

/** What a repeated reserve request with a known key should do. */
function replay(r: Row, input: ReserveInput, now: Date): ReservationView {
  if (!sameRequest(r, input)) {
    throw new BookingError(
      "IDEMPOTENCY_CONFLICT",
      "This request key was already used for a different slot.",
      422
    );
  }
  if (r.status === "HELD" && r.expiresAt <= now) {
    throw new BookingError("RESERVATION_EXPIRED", "Your hold on this slot has expired. Please select the time again.", 409);
  }
  if (r.status === "RELEASED" || r.status === "EXPIRED") {
    throw new BookingError("RESERVATION_EXPIRED", "Your hold on this slot has expired. Please select the time again.", 409);
  }
  return view(r);
}

export async function reserveSlot(input: ReserveInput, now: Date = new Date()): Promise<ReservationView> {
  const { studentId, teacherId, rateId, slotStart } = input;
  if (!isUuid(teacherId)) throw new BookingError("TEACHER_NOT_AVAILABLE", "Teacher not found or not available", 404);
  if (rateId !== null && !isUuid(rateId)) throw new BookingError("INVALID_RATE", "Invalid rate selected", 400);
  if (!isValidIdempotencyKey(input.idempotencyKey)) {
    throw new BookingError("INVALID_SLOT", "A valid Idempotency-Key is required.", 400);
  }
  if (!isValidTimeZone(input.studentTimeZone)) throw new BookingError("INVALID_SLOT", "Unrecognised time zone.", 400);
  if (Number.isNaN(slotStart.getTime()) || slotStart <= now) {
    throw new BookingError("INVALID_SLOT", "The selected time must be in the future.", 400);
  }

  // A retry of a request that already succeeded: answer from the ledger.
  const existing = await db.slotReservation.findUnique({
    where: { studentId_idempotencyKey: { studentId, idempotencyKey: input.idempotencyKey } },
    include: { teacher: { select: { name: true } } },
  });
  if (existing) return replay(existing, input, now);

  // Everything that can fail without the lock.
  const probeDate = localDateKey(slotStart, "UTC");
  const range = { fromDate: addDaysToDateKey(probeDate, -1), toDate: addDaysToDateKey(probeDate, 1) };
  const pre = await loadAvailability(db, teacherId, { ...range, now });
  if (!pre.teacherFound || pre.status !== "APPROVED") {
    throw new BookingError("TEACHER_NOT_AVAILABLE", "Teacher not found or not available", 404);
  }
  const quote = await quoteClassOption(pre, rateId);
  if (quote.isDemo && (await hasUsedDemo(studentId, teacherId))) throw new DemoAlreadyUsedError();
  const durationMinutes = classMinutesFor(quote.isDemo, pre.preferences);
  const endAt = new Date(slotStart.getTime() + durationMinutes * 60_000);

  try {
    const createdId = await db.$transaction(
      async (tx) => {
        await lockTeacherCalendar(tx, teacherId);
        await expireLapsedHolds(tx, teacherId, now);

        // Another request with this key may have won while we waited for the lock.
        const raced = await tx.slotReservation.findUnique({
          where: { studentId_idempotencyKey: { studentId, idempotencyKey: input.idempotencyKey } },
          select: { id: true },
        });
        if (raced) return raced.id;

        // A student changing their mind about a slot with one teacher swaps the
        // hold rather than stacking up several.
        const superseded = await tx.slotReservation.findMany({
          where: { studentId, teacherId, status: "HELD" },
          select: { id: true, startAt: true },
        });
        if (superseded.length > 0) {
          await tx.slotReservation.updateMany({
            where: { id: { in: superseded.map((r) => r.id) }, status: "HELD" },
            data: { status: "RELEASED", releasedAt: now, releaseReason: "SUPERSEDED" },
          });
          await tx.bookingScheduleEvent.createMany({
            data: superseded.map((r) => ({
              kind: "RELEASED" as const,
              teacherId,
              studentId,
              reservationId: r.id,
              fromStart: r.startAt,
              actor: "STUDENT",
              detail: "SUPERSEDED",
            })),
          });
        }
        const open = await tx.slotReservation.count({ where: { studentId, status: "HELD", expiresAt: { gt: now } } });
        if (open >= MAX_ACTIVE_HOLDS_PER_STUDENT) {
          throw new BookingError(
            "TOO_MANY_HOLDS",
            "You already have several slots on hold. Finish or release one first.",
            429
          );
        }

        // Fresh data, inside the lock.
        const fresh = await loadAvailability(tx, teacherId, { ...range, now });
        if (!findBookableSlot(toEngineInput(fresh, now), slotStart, durationMinutes)) {
          throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
        }
        await assertTeacherFree(tx, teacherId, slotStart, endAt, undefined, undefined, now);

        const created = await tx.slotReservation.create({
          data: {
            teacherId,
            studentId,
            startAt: slotStart,
            endAt,
            bookingType: quote.bookingType,
            rateId,
            durationMinutes,
            quotedCoins: quote.coins,
            status: "HELD",
            expiresAt: new Date(now.getTime() + RESERVATION_HOLD_MINUTES * 60_000),
            idempotencyKey: input.idempotencyKey,
            studentTimeZone: input.studentTimeZone,
          },
          select: { id: true },
        });
        await recordScheduleEvent(tx, {
          kind: "RESERVED",
          teacherId,
          studentId,
          reservationId: created.id,
          toStart: slotStart,
          actor: "STUDENT",
        });
        return created.id;
      },
      { timeout: 15_000 }
    );
    const row = await readRow(createdId);
    if (!row) throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
    return replay(row, input, now);
  } catch (error) {
    if (isOverlapViolation(error)) throw new BookingError("SLOT_TAKEN", SLOT_GONE_MESSAGE, 409);
    throw error;
  }
}

/** The student's own reservation, or "not found" — never someone else's. */
export async function getReservation(studentId: string, reservationId: string): Promise<ReservationView> {
  if (!isUuid(reservationId)) throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
  const row = await readRow(reservationId);
  if (!row || row.studentId !== studentId) {
    throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
  }
  if (row.status === "HELD" && row.expiresAt <= new Date()) {
    // Report the truth without waiting for the sweep.
    return { ...view(row), status: "EXPIRED" };
  }
  return view(row);
}

export interface ConfirmedBookingView {
  id: string;
  sessionId: string | null;
  type: "DEMO" | "HOURLY" | "COURSE";
  status: string;
  /** Coins held for the class. */
  amountPaid: number;
  slotStart: string;
  slotEnd: string;
}

async function bookingViewFor(row: Row): Promise<ConfirmedBookingView | null> {
  if (!row.bookingId) return null;
  const booking = await db.booking.findUnique({
    where: { id: row.bookingId },
    select: { id: true, type: true, status: true, amountPaid: true },
  });
  if (!booking) return null;
  return {
    id: booking.id,
    sessionId: row.sessionId,
    type: booking.type,
    status: booking.status,
    amountPaid: booking.amountPaid,
    slotStart: row.startAt.toISOString(),
    slotEnd: row.endAt.toISOString(),
  };
}

export interface ConfirmResult {
  reservation: ReservationView;
  booking: ConfirmedBookingView | null;
  /** True when this reservation was already confirmed: nothing was charged again. */
  replayed: boolean;
}

/**
 * Pay for and book a held slot. Safe to call twice: the second call finds the
 * reservation CONFIRMED and returns the same booking.
 */
export async function confirmReservation(
  input: { studentId: string; reservationId: string },
  now: Date = new Date()
): Promise<ConfirmResult> {
  const { studentId, reservationId } = input;
  if (!isUuid(reservationId)) throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
  const row = await readRow(reservationId);
  // Someone else's reservation is indistinguishable from a missing one.
  if (!row || row.studentId !== studentId) {
    throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
  }
  if (row.status === "CONFIRMED") {
    return { reservation: view(row), booking: await bookingViewFor(row), replayed: true };
  }
  if (row.status !== "HELD" || row.expiresAt <= now) {
    throw new BookingError("RESERVATION_EXPIRED", "Your hold on this slot has expired. Please select the time again.", 409);
  }

  try {
    await bookClass(
      {
        studentId,
        teacherId: row.teacherId,
        rateId: row.rateId,
        slotStart: row.startAt,
        reservationId: row.id,
        studentTimeZone: row.studentTimeZone,
      },
      now
    );
    const done = (await readRow(row.id)) ?? row;
    return { reservation: view(done), booking: await bookingViewFor(done), replayed: false };
  } catch (error) {
    // A concurrent confirm of this same reservation won the race: it is
    // booked now, so answer as a replay rather than an error.
    if (error instanceof BookingError && error.code === "RESERVATION_EXPIRED") {
      const again = await readRow(row.id);
      if (again?.status === "CONFIRMED") {
        return { reservation: view(again), booking: await bookingViewFor(again), replayed: true };
      }
    }
    throw error;
  }
}

/** The student leaves without paying. Releasing twice is harmless. */
export async function releaseReservation(
  input: { studentId: string; reservationId: string },
  now: Date = new Date()
): Promise<{ released: boolean }> {
  const { studentId, reservationId } = input;
  if (!isUuid(reservationId)) throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
  const row = await readRow(reservationId);
  if (!row || row.studentId !== studentId) {
    throw new BookingError("RESERVATION_NOT_FOUND", "Reservation not found.", 404);
  }
  if (row.status === "CONFIRMED") {
    throw new BookingError("NOT_RESCHEDULABLE", "This class is already booked. Cancel it from My Classes.", 409);
  }
  if (row.status !== "HELD") return { released: false };

  const result = await db.$transaction(async (tx) => {
    const flipped = await tx.slotReservation.updateMany({
      where: { id: row.id, studentId, status: "HELD" },
      data: { status: "RELEASED", releasedAt: now, releaseReason: "STUDENT_RELEASED" },
    });
    if (flipped.count === 0) return false;
    await recordScheduleEvent(tx, {
      kind: "RELEASED",
      teacherId: row.teacherId,
      studentId,
      reservationId: row.id,
      fromStart: row.startAt,
      actor: "STUDENT",
      detail: "STUDENT_RELEASED",
    });
    return true;
  });
  return { released: result };
}

/** Cron: expire every hold whose time has run out. Returns how many. */
export async function sweepLapsedReservations(now: Date = new Date()): Promise<number> {
  return db.$transaction((tx) => expireLapsedHolds(tx, null, now));
}
