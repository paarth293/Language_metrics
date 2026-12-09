/**
 * Writes to the slot ledger (SlotReservation + BookingScheduleEvent).
 *
 * Every function takes the caller's transaction and expects the teacher's
 * calendar lock to be held (see lockTeacherCalendar), so these run one at a
 * time per teacher. The exclusion constraint in the migration is the backstop
 * if that discipline is ever broken.
 */
import type { Tx } from "@repo/database";

export type ScheduleActor = "STUDENT" | "TEACHER" | "SYSTEM" | "ADMIN";

/** How long a student has to pay for a held slot. */
export const RESERVATION_HOLD_MINUTES = 10;
/** Holds one student may have open at once, across teachers. */
export const MAX_ACTIVE_HOLDS_PER_STUDENT = 3;

export async function recordScheduleEvent(
  tx: Tx,
  e: {
    kind: "RESERVED" | "CONFIRMED" | "RELEASED" | "EXPIRED" | "CANCELLED" | "RESCHEDULED";
    teacherId: string;
    studentId?: string | null;
    reservationId?: string | null;
    bookingId?: string | null;
    sessionId?: string | null;
    fromStart?: Date | null;
    toStart?: Date | null;
    actor: ScheduleActor;
    detail?: string | null;
  }
): Promise<void> {
  await tx.bookingScheduleEvent.create({
    data: {
      kind: e.kind,
      teacherId: e.teacherId,
      studentId: e.studentId ?? null,
      reservationId: e.reservationId ?? null,
      bookingId: e.bookingId ?? null,
      sessionId: e.sessionId ?? null,
      fromStart: e.fromStart ?? null,
      toStart: e.toStart ?? null,
      actor: e.actor,
      detail: e.detail ?? null,
    },
  });
}

/**
 * Turn every hold on this teacher that has run out of time into EXPIRED.
 * Called under the lock before any insert, so a lapsed hold can never keep
 * blocking the exclusion constraint.
 */
export async function expireLapsedHolds(tx: Tx, teacherId: string | null, now: Date): Promise<number> {
  const lapsed = await tx.slotReservation.findMany({
    where: { status: "HELD", expiresAt: { lte: now }, ...(teacherId ? { teacherId } : {}) },
    select: { id: true, teacherId: true, studentId: true, startAt: true },
    take: 500,
  });
  if (lapsed.length === 0) return 0;
  const res = await tx.slotReservation.updateMany({
    where: { id: { in: lapsed.map((r) => r.id) }, status: "HELD", expiresAt: { lte: now } },
    data: { status: "EXPIRED", releasedAt: now, releaseReason: "HOLD_EXPIRED" },
  });
  await tx.bookingScheduleEvent.createMany({
    data: lapsed.map((r) => ({
      kind: "EXPIRED" as const,
      teacherId: r.teacherId,
      studentId: r.studentId,
      reservationId: r.id,
      fromStart: r.startAt,
      actor: "SYSTEM",
      detail: "HOLD_EXPIRED",
    })),
  });
  return res.count;
}

/** True when Postgres refused an insert/update because two active ranges overlap. */
export function isOverlapViolation(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message}` : String(error);
  const meta = (error as { meta?: { code?: string; message?: string } } | null)?.meta;
  return (
    text.includes("SlotReservation_no_overlap") ||
    meta?.code === "23P01" ||
    (meta?.message ?? "").includes("SlotReservation_no_overlap")
  );
}

export interface MirrorInput {
  teacherId: string;
  studentId: string;
  start: Date;
  end: Date;
  bookingType: "DEMO" | "HOURLY" | "COURSE";
  rateId: string | null;
  durationMinutes: number;
  coins: number;
  bookingId: string;
  sessionId: string;
  studentTimeZone?: string | null;
  /** The HELD reservation being confirmed; absent for a booking made in one step. */
  reservationId?: string;
}

/**
 * Record that this class now occupies the teacher's time: confirm the HELD
 * reservation, or — for a booking made in one step — insert a CONFIRMED row.
 * Returns the reservation id.
 */
export async function mirrorConfirmedSlot(tx: Tx, m: MirrorInput, now: Date): Promise<string> {
  if (m.reservationId) {
    await tx.slotReservation.update({
      where: { id: m.reservationId },
      data: { status: "CONFIRMED", bookingId: m.bookingId, sessionId: m.sessionId, confirmedAt: now },
    });
    return m.reservationId;
  }
  const created = await tx.slotReservation.create({
    data: {
      teacherId: m.teacherId,
      studentId: m.studentId,
      startAt: m.start,
      endAt: m.end,
      bookingType: m.bookingType,
      rateId: m.rateId,
      durationMinutes: m.durationMinutes,
      quotedCoins: m.coins,
      status: "CONFIRMED",
      expiresAt: now,
      idempotencyKey: `direct:${m.sessionId}`,
      studentTimeZone: m.studentTimeZone ?? null,
      bookingId: m.bookingId,
      sessionId: m.sessionId,
      confirmedAt: now,
    },
    select: { id: true },
  });
  return created.id;
}
