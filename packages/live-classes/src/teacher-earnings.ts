/**
 * The teacher earnings ledger.
 *
 * `Booking.teacherEarnings` is a per-booking snapshot, not a ledger: it is
 * rewritten when a class settles, knows nothing about refunds or payouts, and
 * cannot say what is withdrawable. This module is the single writer of
 * `TeacherLedgerEntry`, an append-only, signed, idempotent record of what each
 * teacher has earned, had reversed, and been paid.
 *
 * Money rules (see `splitRevenue` for the arithmetic):
 *   - Earnings are recorded once, when a class settles and the student's coins
 *     are captured. A held (upcoming) class is an expectation, never a row.
 *   - Gross = what the student was charged for the class; the platform keeps
 *     `commissionPct` of it and the teacher the rest. The three are stored
 *     separately so any total can be re-derived.
 *   - An earning is PENDING until `availableAt` (settlement + hold), then
 *     AVAILABLE, and only AVAILABLE money can be paid out.
 *   - History is never edited. A re-settle for a different amount, a refund or
 *     a dispute writes a REVERSAL / ADJUSTMENT row that points at the original.
 */
import { db, type Tx } from "@repo/database";
import { TEACHER_EARNING_HOLD_HOURS, splitRevenue } from "@repo/api-contracts";

export type LedgerSource = "SETTLEMENT" | "RECONCILIATION" | "ADMIN";

export interface ClassEarningInput {
  teacherId: string;
  bookingId: string;
  classSessionId: string;
  /** What the student was charged for this class, in coins. 0 clears the earning. */
  chargedCoins: number;
  /** The percentage snapshotted on the booking when it was made. */
  commissionPct: number;
  source: LedgerSource;
  /** When the class settled. The hold period is counted from here. */
  settledAt?: Date;
  note?: string;
}

export type ClassEarningAction = "created" | "adjusted" | "reversed" | "unchanged";

export interface ClassEarningResult {
  action: ClassEarningAction;
  /** Net teacher amount the ledger holds for this class after the call. */
  teacherAmount: number;
  /** Signed change this call made to the teacher's net amount (0 if none). */
  delta: number;
}

export function earningAvailableAt(settledAt: Date): Date {
  return new Date(settledAt.getTime() + TEACHER_EARNING_HOLD_HOURS * 3_600_000);
}

/** Take the class session's row lock so concurrent syncs for it queue up. */
async function lockSession(tx: Tx, classSessionId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "ClassSession" WHERE "id" = ${classSessionId}::uuid FOR UPDATE`;
}

/**
 * Make the ledger say that this class earned `chargedCoins`, writing only the
 * difference.
 *
 *   no rows yet, charged > 0   -> one CLASS_EARNING
 *   rows already match         -> nothing (this is the retry / re-run case)
 *   charged went down          -> a REVERSAL for the difference
 *   charged went up            -> an ADJUSTMENT for the difference
 *
 * Idempotent two ways: the class's session row is locked for the rest of the
 * transaction (so two callers queue instead of both reading the same state),
 * and every row carries a unique key derived from the transition it makes
 * (`INSERT ... ON CONFLICT DO NOTHING`), so even an unlocked duplicate cannot
 * double-write. A failed insert-on-conflict does not abort the transaction.
 *
 * Call it inside the transaction that moves the student's coins.
 */
export async function syncClassEarning(tx: Tx, input: ClassEarningInput): Promise<ClassEarningResult> {
  const { teacherId, bookingId, classSessionId } = input;
  if (!Number.isSafeInteger(input.chargedCoins) || input.chargedCoins < 0) {
    throw new RangeError(`chargedCoins must be a non-negative integer, got ${input.chargedCoins}`);
  }
  await lockSession(tx, classSessionId);

  const rows = await tx.teacherLedgerEntry.findMany({
    where: { classSessionId, kind: { in: ["CLASS_EARNING", "REVERSAL", "ADJUSTMENT"] } },
    select: { id: true, kind: true, grossAmount: true, commissionAmount: true, teacherAmount: true, availableAt: true, commissionPct: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const earning = rows.find((r) => r.kind === "CLASS_EARNING");
  const current = rows.reduce(
    (sum, r) => ({
      gross: sum.gross + r.grossAmount,
      commission: sum.commission + r.commissionAmount,
      teacher: sum.teacher + r.teacherAmount,
    }),
    { gross: 0, commission: 0, teacher: 0 }
  );

  // A class keeps the percentage it was first earned at, so a later change to
  // the platform setting cannot quietly re-price history.
  const pct = earning?.commissionPct ?? input.commissionPct;
  const target = splitRevenue(input.chargedCoins, pct);

  if (!earning) {
    if (target.gross === 0) return { action: "unchanged", teacherAmount: 0, delta: 0 };
    const settledAt = input.settledAt ?? new Date();
    const created = await tx.teacherLedgerEntry.createMany({
      data: [
        {
          teacherId,
          kind: "CLASS_EARNING",
          bookingId,
          classSessionId,
          grossAmount: target.gross,
          commissionPct: target.commissionPct,
          commissionAmount: target.commission,
          teacherAmount: target.teacher,
          availableAt: earningAvailableAt(settledAt),
          // Dated when the class settled, so a backfilled historical earning
          // lands in the month it was earned, not the month it was recorded.
          createdAt: settledAt,
          idempotencyKey: `earning:${classSessionId}`,
          source: input.source,
          note: input.note ?? null,
        },
      ],
      skipDuplicates: true,
    });
    return created.count > 0
      ? { action: "created", teacherAmount: target.teacher, delta: target.teacher }
      : { action: "unchanged", teacherAmount: current.teacher, delta: 0 };
  }

  const dGross = target.gross - current.gross;
  const dCommission = target.commission - current.commission;
  const dTeacher = target.teacher - current.teacher;
  if (dGross === 0 && dCommission === 0 && dTeacher === 0) {
    return { action: "unchanged", teacherAmount: current.teacher, delta: 0 };
  }

  const reversing = dGross < 0;
  const created = await tx.teacherLedgerEntry.createMany({
    data: [
      {
        teacherId,
        kind: reversing ? "REVERSAL" : "ADJUSTMENT",
        bookingId,
        classSessionId,
        reversesEntryId: reversing ? earning.id : null,
        grossAmount: dGross,
        commissionPct: target.commissionPct,
        commissionAmount: dCommission,
        teacherAmount: dTeacher,
        // The correction waits (or not) exactly as the earning it corrects.
        availableAt: earning.availableAt,
        idempotencyKey: `earning-sync:${classSessionId}:${current.gross}>${target.gross}`,
        source: input.source,
        note: input.note ?? null,
      },
    ],
    skipDuplicates: true,
  });
  if (created.count === 0) return { action: "unchanged", teacherAmount: current.teacher, delta: 0 };
  return { action: reversing ? "reversed" : "adjusted", teacherAmount: target.teacher, delta: dTeacher };
}

/**
 * Reverse (part of) a settled class's earning, e.g. a refund or a lost dispute.
 * `refundedCoins` is how much of what the student was charged is being given
 * back; the commission is reversed pro rata so the platform and the teacher
 * give back the same share they took.
 */
export async function reverseClassEarning(
  tx: Tx,
  input: { classSessionId: string; refundedCoins: number; source: LedgerSource; note?: string }
): Promise<ClassEarningResult> {
  if (!Number.isSafeInteger(input.refundedCoins) || input.refundedCoins <= 0) {
    throw new RangeError(`refundedCoins must be a positive integer, got ${input.refundedCoins}`);
  }
  await lockSession(tx, input.classSessionId);
  const rows = await tx.teacherLedgerEntry.findMany({
    where: { classSessionId: input.classSessionId, kind: { in: ["CLASS_EARNING", "REVERSAL", "ADJUSTMENT"] } },
    select: { teacherId: true, bookingId: true, kind: true, grossAmount: true, commissionPct: true },
  });
  const earning = rows.find((r) => r.kind === "CLASS_EARNING");
  if (!earning || !earning.bookingId) throw new Error(`Class ${input.classSessionId} has no recorded earning to reverse.`);
  const remaining = rows.reduce((sum, r) => sum + r.grossAmount, 0);
  if (input.refundedCoins > remaining) {
    throw new RangeError(`Cannot reverse ${input.refundedCoins} coins: only ${remaining} remain on this class.`);
  }
  return syncClassEarning(tx, {
    teacherId: earning.teacherId,
    bookingId: earning.bookingId,
    classSessionId: input.classSessionId,
    chargedCoins: remaining - input.refundedCoins,
    commissionPct: earning.commissionPct,
    source: input.source,
    note: input.note,
  });
}

// ── Balances ───────────────────────────────────────────────────────────────

export interface LedgerRowForSummary {
  kind: "CLASS_EARNING" | "REVERSAL" | "ADJUSTMENT" | "PAYOUT";
  grossAmount: number;
  commissionAmount: number;
  teacherAmount: number;
  availableAt: Date | null;
}

export interface EarningsBalances {
  /** Net teacher earnings ever, after reversals and adjustments. */
  totalEarned: number;
  /** Of that, still inside the hold period. Not withdrawable. */
  pending: number;
  /** Paid out to the teacher (net of failed payouts). */
  paidOut: number;
  /** What can be paid out now: earned - pending - paidOut, never below 0. */
  available: number;
  /** If payouts ever exceeded released earnings, by how much. Normally 0. */
  overpaid: number;
  /** Student money attributed to classes, net of reversals. */
  gross: number;
  /** The platform's share of that. */
  commission: number;
}

/**
 * The definitive meaning of every balance, over in-memory rows. The SQL in
 * `getEarningsBalances` mirrors it clause for clause; the tests pin both to
 * the same numbers.
 */
export function summarizeLedger(rows: LedgerRowForSummary[], now: Date): EarningsBalances {
  let totalEarned = 0;
  let pending = 0;
  let paidOut = 0;
  let gross = 0;
  let commission = 0;
  for (const r of rows) {
    gross += r.grossAmount;
    commission += r.commissionAmount;
    if (r.kind === "PAYOUT") {
      paidOut -= r.teacherAmount;
      continue;
    }
    totalEarned += r.teacherAmount;
    if (r.availableAt && r.availableAt.getTime() > now.getTime()) pending += r.teacherAmount;
  }
  const raw = totalEarned - pending - paidOut;
  return { totalEarned, pending, paidOut, available: Math.max(0, raw), overpaid: Math.max(0, -raw), gross, commission };
}

interface BalanceRow {
  totalEarned: number;
  pending: number;
  paidOut: number;
  gross: number;
  commission: number;
}

/** One statement, no row transfer: aggregates only. Accepts a transaction so a payout can check under a lock. */
export async function getEarningsBalances(
  teacherId: string,
  now: Date = new Date(),
  client: Pick<Tx, "$queryRaw"> = db
): Promise<EarningsBalances> {
  const rows = await client.$queryRaw<BalanceRow[]>`
    SELECT
      COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'), 0)::float8 AS "totalEarned",
      COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'
        AND "availableAt" > (${now}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 AS "pending",
      COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0)::float8 AS "paidOut",
      COALESCE(SUM("grossAmount"), 0)::float8 AS "gross",
      COALESCE(SUM("commissionAmount"), 0)::float8 AS "commission"
    FROM "TeacherLedgerEntry"
    WHERE "teacherId" = ${teacherId}::uuid
  `;
  const row = rows[0];
  if (!row) throw new Error("Ledger balance query returned no row.");
  const raw = row.totalEarned - row.pending - row.paidOut;
  return {
    totalEarned: row.totalEarned,
    pending: row.pending,
    paidOut: row.paidOut,
    available: Math.max(0, raw),
    overpaid: Math.max(0, -raw),
    gross: row.gross,
    commission: row.commission,
  };
}

/**
 * Upcoming earnings: classes that are paid for (coins held) but not yet taught.
 * An expectation, so it comes from the live hold, not the ledger, and is never
 * added to any balance above. Per class the split is rounded exactly as
 * `splitRevenue` rounds it at settlement.
 */
export async function getUpcomingExpected(
  teacherId: string,
  client: Pick<Tx, "$queryRaw"> = db
): Promise<{ classes: number; gross: number; commission: number; teacher: number }> {
  const rows = await client.$queryRaw<{ classes: number; gross: number; commission: number }[]>`
    SELECT
      COUNT(*)::int AS "classes",
      COALESCE(SUM(sb."heldCoins"), 0)::float8 AS "gross",
      COALESCE(SUM((sb."heldCoins" * b."commissionPct" + 50) / 100), 0)::float8 AS "commission"
    FROM "SessionBilling" sb
    JOIN "ClassSession" s ON s.id = sb."classSessionId"
    JOIN "Booking" b ON b.id = s."bookingId"
    WHERE sb."teacherId" = ${teacherId}::uuid
      AND sb.status = 'HELD'
      AND s.status IN ('SCHEDULED', 'ONGOING')
      AND b.status <> 'CANCELLED'
  `;
  const row = rows[0];
  if (!row) throw new Error("Upcoming earnings query returned no row.");
  return { classes: row.classes, gross: row.gross, commission: row.commission, teacher: row.gross - row.commission };
}

// ── Payouts ────────────────────────────────────────────────────────────────

export class PayoutError extends Error {
  constructor(message: string, readonly code: "TEACHER_NOT_FOUND" | "INSUFFICIENT_AVAILABLE" | "INVALID_AMOUNT") {
    super(message);
    this.name = "PayoutError";
  }
}

/**
 * Create a payout and its ledger row together, refusing to pay more than the
 * teacher has available. The teacher's profile row is locked first, so two
 * admins paying the same teacher at once queue up and the second sees the
 * first's debit instead of both spending the same balance.
 */
export async function createLedgerPayout(input: {
  teacherId: string;
  amount: number;
  note: string;
  status?: "PENDING" | "PAID";
  now?: Date;
}): Promise<{ payoutId: string; availableAfter: number }> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new PayoutError("Payout amount must be a positive whole number.", "INVALID_AMOUNT");
  }
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ userId: string }[]>`
      SELECT "userId" FROM "TeacherProfile" WHERE "userId" = ${input.teacherId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new PayoutError("Teacher not found.", "TEACHER_NOT_FOUND");

    const balances = await getEarningsBalances(input.teacherId, input.now ?? new Date(), tx);
    if (input.amount > balances.available) {
      throw new PayoutError(
        `Only ${balances.available} is available to pay out (${balances.pending} is still in its hold period).`,
        "INSUFFICIENT_AVAILABLE"
      );
    }

    const now = input.now ?? new Date();
    const payout = await tx.payout.create({
      data: {
        teacherId: input.teacherId,
        amount: input.amount,
        status: input.status ?? "PAID",
        periodStart: now,
        periodEnd: now,
        transactionRef: input.note,
      },
    });
    await tx.teacherLedgerEntry.create({
      data: {
        teacherId: input.teacherId,
        kind: "PAYOUT",
        payoutId: payout.id,
        teacherAmount: -input.amount,
        idempotencyKey: `payout:${payout.id}`,
        source: "ADMIN",
        note: input.note,
      },
    });
    return { payoutId: payout.id, availableAfter: balances.available - input.amount };
  });
}

/**
 * A payout that failed never reached the teacher: give the money back on the
 * ledger with a positive PAYOUT row. Safe to call twice.
 */
export async function returnFailedPayout(tx: Tx, payout: { id: string; teacherId: string; amount: number }): Promise<boolean> {
  const created = await tx.teacherLedgerEntry.createMany({
    data: [
      {
        teacherId: payout.teacherId,
        kind: "PAYOUT",
        payoutId: payout.id,
        teacherAmount: payout.amount,
        idempotencyKey: `payout-failed:${payout.id}`,
        source: "ADMIN",
        note: "Payout failed; amount returned to the teacher's balance.",
      },
    ],
    skipDuplicates: true,
  });
  return created.count > 0;
}
