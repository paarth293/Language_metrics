/**
 * Reconcile history with the teacher earnings ledger.
 *
 * Classes that settled before the ledger existed have a `Booking.teacherEarnings`
 * snapshot but no ledger row, so the new dashboards would show them as unpaid.
 * This finds them and records them, but only on evidence:
 *
 *   - the session is COMPLETED and its billing row says SETTLED with coins
 *     charged;
 *   - and a coin SPEND exists for exactly that class (`settle:<id>:spend`),
 *     debited from the booking's own student for exactly the coins charged
 *     (or, for a legacy booking with no billing row, a SPEND written at
 *     booking time, found by the same matching settlement uses).
 *
 * "A booking exists" and "the booking is COMPLETED" are never enough: a class
 * that was refunded, cancelled, a no-show or never paid has no capture and is
 * skipped. Anything that does not add up is reported as an anomaly and left
 * alone.
 *
 * Safe by construction:
 *   - Dry run by default. `apply` is explicit, and the CLI also refuses a
 *     non-local database unless the host is named.
 *   - Only appends ledger rows; never edits or deletes anything. A repeat run
 *     finds the rows it wrote and plans nothing (idempotent), and the ledger's
 *     unique keys make that true even if two runs overlap.
 *   - Disagreeing amounts and the 20%-vs-30% commission snapshots are reported;
 *     they are only changed when asked for with their own flag.
 */
import { db, type Tx } from "@repo/database";
import { PLATFORM_COMMISSION_PCT, splitRevenue } from "@repo/api-contracts";
import { bookingWasNeverPaid } from "./settlement";
import { earningAvailableAt, syncClassEarning } from "./teacher-earnings";

export type AnomalyCode =
  | "CHARGE_WITHOUT_CAPTURE"
  | "CAPTURE_MISMATCH"
  | "COMPLETED_BUT_HELD"
  | "SETTLEMENT_FAILED"
  | "LEGACY_UNPAID"
  | "LEDGER_MISMATCH"
  | "WRONG_TEACHER_IN_LEDGER"
  | "NON_STANDARD_COMMISSION"
  | "BOOKING_SNAPSHOT_MISMATCH"
  | "BOOKING_STATUS_MISMATCH"
  | "UPCOMING_WITHOUT_HOLD"
  | "PURCHASE_WITHOUT_CREDIT"
  | "PAYOUTS_EXCEED_EARNINGS";

export interface Anomaly {
  code: AnomalyCode;
  classSessionId?: string;
  bookingId?: string;
  teacherId?: string;
  detail: string;
}

export interface SessionFacts {
  classSessionId: string;
  bookingId: string;
  teacherId: string;
  studentId: string;
  /** When the class ended or was settled, for dating a backfilled row. */
  endedAt: Date;
  booking: {
    status: string;
    amountPaid: number;
    commissionPct: number;
    commissionAmount: number;
    teacherEarnings: number;
  };
  billing: { status: string; chargedCoins: number; settledAt: Date | null } | null;
  /** Net of every earning, reversal and adjustment already on the ledger. */
  ledger: { rows: number; gross: number; commission: number; teacher: number; otherTeacherIds: string[] };
  /** The coin SPEND recorded for this class's settlement, if any. */
  capture: { amount: number; userId: string } | null;
  /** For a class with no billing row: was it paid up front at booking time? */
  legacyPaid: boolean | null;
}

export interface PlannedEarning {
  classSessionId: string;
  bookingId: string;
  teacherId: string;
  chargedCoins: number;
  commissionPct: number;
  commission: number;
  teacher: number;
  settledAt: Date;
  availableAt: Date;
  basis: "billing-capture" | "legacy-spend";
}

export interface PlannedAdjustment {
  classSessionId: string;
  bookingId: string;
  teacherId: string;
  ledgerGross: number;
  expectedGross: number;
  commissionPct: number;
}

export interface SessionPlan {
  earning?: PlannedEarning;
  adjustment?: PlannedAdjustment;
  anomalies: Anomaly[];
}

/** Decide what one COMPLETED session needs. Pure: no I/O, fully testable. */
export function planSession(f: SessionFacts): SessionPlan {
  const anomalies: Anomaly[] = [];
  const at = { classSessionId: f.classSessionId, bookingId: f.bookingId, teacherId: f.teacherId };
  let expected = 0;
  let basis: PlannedEarning["basis"] = "billing-capture";
  let trusted = true;

  if (f.billing) {
    switch (f.billing.status) {
      case "SETTLED": {
        expected = f.billing.chargedCoins;
        if (expected > 0) {
          if (!f.capture) {
            trusted = false;
            anomalies.push({ ...at, code: "CHARGE_WITHOUT_CAPTURE", detail: `Billing says ${expected} coins were charged but there is no settlement SPEND for this class. Not credited.` });
          } else if (f.capture.amount !== -expected || f.capture.userId !== f.studentId) {
            trusted = false;
            anomalies.push({ ...at, code: "CAPTURE_MISMATCH", detail: `Billing charged ${expected} coins to the student but the SPEND is ${f.capture.amount} on another account or amount. Not credited.` });
          }
        }
        break;
      }
      case "REFUNDED":
        expected = 0;
        break;
      case "FAILED":
        expected = 0;
        anomalies.push({ ...at, code: "SETTLEMENT_FAILED", detail: "Settlement failed and was flagged for review; nothing was charged." });
        break;
      default:
        trusted = false;
        anomalies.push({ ...at, code: "COMPLETED_BUT_HELD", detail: `Session is COMPLETED but its billing is ${f.billing.status}. Not credited.` });
    }
  } else {
    basis = "legacy-spend";
    if (f.legacyPaid) {
      expected = f.booking.amountPaid;
    } else if (f.booking.amountPaid > 0) {
      anomalies.push({ ...at, code: "LEGACY_UNPAID", detail: `No billing row and no up-front payment found for a ${f.booking.amountPaid}-coin booking. Not credited.` });
    }
  }

  if (f.booking.status !== "COMPLETED") {
    anomalies.push({ ...at, code: "BOOKING_STATUS_MISMATCH", detail: `Session is COMPLETED but the booking is ${f.booking.status}.` });
  }
  if (f.ledger.otherTeacherIds.length > 0) {
    anomalies.push({ ...at, code: "WRONG_TEACHER_IN_LEDGER", detail: `Ledger rows for this class belong to a different teacher than the booking's (${f.ledger.otherTeacherIds.length}).` });
  }

  if (expected > 0) {
    if (f.booking.commissionPct !== PLATFORM_COMMISSION_PCT) {
      anomalies.push({ ...at, code: "NON_STANDARD_COMMISSION", detail: `Booked at ${f.booking.commissionPct}% commission; the platform rate is ${PLATFORM_COMMISSION_PCT}%. Kept as booked.` });
    }
    const split = splitRevenue(expected, f.booking.commissionPct);
    if (f.booking.amountPaid !== split.gross || f.booking.commissionAmount !== split.commission || f.booking.teacherEarnings !== split.teacher) {
      anomalies.push({
        ...at,
        code: "BOOKING_SNAPSHOT_MISMATCH",
        detail: `Booking says ${f.booking.amountPaid}/${f.booking.commissionAmount}/${f.booking.teacherEarnings} (paid/commission/teacher); the class charged ${split.gross} which splits ${split.commission}/${split.teacher}.`,
      });
    }
  }

  if (!trusted) return { anomalies };

  if (f.ledger.rows === 0) {
    if (expected === 0) return { anomalies };
    const split = splitRevenue(expected, f.booking.commissionPct);
    const settledAt = f.billing?.settledAt ?? f.endedAt;
    return {
      anomalies,
      earning: {
        classSessionId: f.classSessionId,
        bookingId: f.bookingId,
        teacherId: f.teacherId,
        chargedCoins: expected,
        commissionPct: split.commissionPct,
        commission: split.commission,
        teacher: split.teacher,
        settledAt,
        availableAt: earningAvailableAt(settledAt),
        basis,
      },
    };
  }

  if (f.ledger.gross !== expected) {
    anomalies.push({ ...at, code: "LEDGER_MISMATCH", detail: `Ledger holds ${f.ledger.gross} gross for this class but it charged ${expected}.` });
    return {
      anomalies,
      adjustment: {
        classSessionId: f.classSessionId,
        bookingId: f.bookingId,
        teacherId: f.teacherId,
        ledgerGross: f.ledger.gross,
        expectedGross: expected,
        commissionPct: f.booking.commissionPct,
      },
    };
  }
  return { anomalies };
}

// ── The run ────────────────────────────────────────────────────────────────

export interface ReconcileOptions {
  /** Write the plan. Default false: look, change nothing. */
  apply?: boolean;
  teacherId?: string;
  batchSize?: number;
  /** Also write ADJUSTMENT/REVERSAL rows for classes whose ledger disagrees with what they charged. */
  adjustMismatches?: boolean;
  /** Also restate unsettled (upcoming) bookings still carrying an old commission to the platform rate. */
  restateUnsettledCommission?: boolean;
}

export interface PlannedPayout {
  payoutId: string;
  teacherId: string;
  amount: number;
  status: string;
  createdAt: Date;
}

export interface PlannedRestate {
  bookingId: string;
  teacherId: string;
  status: string;
  amountPaid: number;
  fromPct: number;
  toPct: number;
  teacherFrom: number;
  teacherTo: number;
}

export interface ReconciliationReport {
  mode: "dry-run" | "apply";
  ledgerTableMissing: boolean;
  scanned: { completedSessions: number; payouts: number; upcomingSessions: number; coinPurchases: number };
  earningsToCreate: PlannedEarning[];
  adjustments: PlannedAdjustment[];
  payoutsToRecord: PlannedPayout[];
  unsettledCommissionRestates: PlannedRestate[];
  upcoming: { classes: number; heldCoins: number; expectedTeacherAtBooked: number; expectedTeacherAtPlatformRate: number; withoutHold: number };
  anomalies: Anomaly[];
  totals: { gross: number; commission: number; teacher: number };
  applied: { earnings: number; adjustments: number; payouts: number; restates: number };
}

const isTableMissing = (err: unknown) => /does not exist|42P01/i.test(err instanceof Error ? err.message : String(err));

async function ledgerTableExists(client: Tx): Promise<boolean> {
  const rows = await client.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('"TeacherLedgerEntry"')::text AS t`;
  return rows[0]?.t != null;
}

export async function reconcileTeacherEarnings(options: ReconcileOptions = {}, client: typeof db = db): Promise<ReconciliationReport> {
  const batchSize = options.batchSize ?? 500;
  const hasLedger = await ledgerTableExists(client);
  const report: ReconciliationReport = {
    mode: options.apply ? "apply" : "dry-run",
    ledgerTableMissing: !hasLedger,
    scanned: { completedSessions: 0, payouts: 0, upcomingSessions: 0, coinPurchases: 0 },
    earningsToCreate: [],
    adjustments: [],
    payoutsToRecord: [],
    unsettledCommissionRestates: [],
    upcoming: { classes: 0, heldCoins: 0, expectedTeacherAtBooked: 0, expectedTeacherAtPlatformRate: 0, withoutHold: 0 },
    anomalies: [],
    totals: { gross: 0, commission: 0, teacher: 0 },
    applied: { earnings: 0, adjustments: 0, payouts: 0, restates: 0 },
  };

  // 1. Completed classes, in id order so a cursor survives concurrent writes.
  let cursor: string | undefined;
  for (;;) {
    const sessions = await client.classSession.findMany({
      where: { status: "COMPLETED", ...(options.teacherId ? { booking: { teacherId: options.teacherId } } : {}) },
      orderBy: { id: "asc" },
      take: batchSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        bookingId: true,
        actualEnd: true,
        scheduledEnd: true,
        booking: {
          select: { teacherId: true, studentId: true, status: true, amountPaid: true, commissionPct: true, commissionAmount: true, teacherEarnings: true, createdAt: true },
        },
        billing: { select: { status: true, chargedCoins: true, settledAt: true } },
      },
    });
    if (sessions.length === 0) break;
    cursor = sessions[sessions.length - 1]!.id;
    report.scanned.completedSessions += sessions.length;
    const ids = sessions.map((s) => s.id);

    const ledgerRows = hasLedger
      ? await client.teacherLedgerEntry.findMany({
          where: { classSessionId: { in: ids }, kind: { in: ["CLASS_EARNING", "REVERSAL", "ADJUSTMENT"] } },
          select: { classSessionId: true, teacherId: true, grossAmount: true, commissionAmount: true, teacherAmount: true },
        })
      : [];
    const captures = await client.coinTransaction.findMany({
      where: { idempotencyKey: { in: ids.map((id) => `settle:${id}:spend`) } },
      select: { idempotencyKey: true, amount: true, userId: true },
    });
    const captureBySession = new Map(captures.map((c) => [c.idempotencyKey!.slice("settle:".length, -":spend".length), c]));

    for (const s of sessions) {
      const mine = ledgerRows.filter((r) => r.classSessionId === s.id);
      const legacyPaid = s.billing ? null : !(await bookingWasNeverPaid({ id: s.bookingId, studentId: s.booking.studentId, amountPaid: s.booking.amountPaid, createdAt: s.booking.createdAt }, client));
      const capture = captureBySession.get(s.id);
      const plan = planSession({
        classSessionId: s.id,
        bookingId: s.bookingId,
        teacherId: s.booking.teacherId,
        studentId: s.booking.studentId,
        endedAt: s.actualEnd ?? s.scheduledEnd,
        booking: s.booking,
        billing: s.billing,
        ledger: {
          rows: mine.length,
          gross: mine.reduce((n, r) => n + r.grossAmount, 0),
          commission: mine.reduce((n, r) => n + r.commissionAmount, 0),
          teacher: mine.reduce((n, r) => n + r.teacherAmount, 0),
          otherTeacherIds: [...new Set(mine.filter((r) => r.teacherId !== s.booking.teacherId).map((r) => r.teacherId))],
        },
        capture: capture ? { amount: capture.amount, userId: capture.userId } : null,
        legacyPaid,
      });
      report.anomalies.push(...plan.anomalies);
      if (plan.earning) report.earningsToCreate.push(plan.earning);
      if (plan.adjustment) report.adjustments.push(plan.adjustment);
    }
  }

  // 2. Payouts that never reached the ledger. Failed payouts moved no money.
  const payouts = await client.payout.findMany({
    where: { status: { in: ["PENDING", "PROCESSING", "PAID"] }, ...(options.teacherId ? { teacherId: options.teacherId } : {}) },
    select: { id: true, teacherId: true, amount: true, status: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  report.scanned.payouts = payouts.length;
  const recorded = hasLedger && payouts.length > 0
    ? new Set((await client.teacherLedgerEntry.findMany({ where: { payoutId: { in: payouts.map((p) => p.id) }, kind: "PAYOUT" }, select: { payoutId: true } })).map((r) => r.payoutId))
    : new Set<string | null>();
  for (const p of payouts) {
    if (!recorded.has(p.id)) report.payoutsToRecord.push({ payoutId: p.id, teacherId: p.teacherId, amount: p.amount, status: p.status, createdAt: p.createdAt });
  }

  // 3. Upcoming classes: paid (coins held), at what commission, and any with no hold.
  const upcoming = await client.classSession.findMany({
    where: { status: { in: ["SCHEDULED", "ONGOING"] }, booking: { status: { not: "CANCELLED" }, ...(options.teacherId ? { teacherId: options.teacherId } : {}) } },
    select: {
      id: true,
      booking: { select: { id: true, teacherId: true, status: true, amountPaid: true, commissionPct: true, teacherEarnings: true } },
      billing: { select: { status: true, heldCoins: true } },
    },
  });
  report.scanned.upcomingSessions = upcoming.length;
  for (const u of upcoming) {
    const held = u.billing?.status === "HELD" ? u.billing.heldCoins : 0;
    if (held === 0) {
      report.upcoming.withoutHold++;
      report.anomalies.push({ code: "UPCOMING_WITHOUT_HOLD", classSessionId: u.id, bookingId: u.booking.id, teacherId: u.booking.teacherId, detail: `Upcoming class (booking ${u.booking.status}) has no coin hold, so it is not counted as paid.` });
      continue;
    }
    const atBooked = splitRevenue(held, u.booking.commissionPct);
    const atPlatform = splitRevenue(held, PLATFORM_COMMISSION_PCT);
    report.upcoming.classes++;
    report.upcoming.heldCoins += held;
    report.upcoming.expectedTeacherAtBooked += atBooked.teacher;
    report.upcoming.expectedTeacherAtPlatformRate += atPlatform.teacher;
    if (u.booking.commissionPct !== PLATFORM_COMMISSION_PCT) {
      report.unsettledCommissionRestates.push({
        bookingId: u.booking.id,
        teacherId: u.booking.teacherId,
        status: u.booking.status,
        amountPaid: u.booking.amountPaid,
        fromPct: u.booking.commissionPct,
        toPct: PLATFORM_COMMISSION_PCT,
        teacherFrom: atBooked.teacher,
        teacherTo: atPlatform.teacher,
      });
    }
  }

  // 4. Coin purchases: every successful payment should have credited coins.
  const purchases = await client.payment.findMany({
    where: { type: "COIN_PURCHASE", status: "SUCCESS", gatewayOrderId: { not: null } },
    select: { gatewayOrderId: true, userId: true },
  });
  report.scanned.coinPurchases = purchases.length;
  if (purchases.length > 0) {
    const credited = new Set(
      (await client.coinTransaction.findMany({ where: { idempotencyKey: { in: purchases.map((p) => `cashfree:${p.gatewayOrderId}`) } }, select: { idempotencyKey: true } })).map((c) => c.idempotencyKey)
    );
    for (const p of purchases) {
      if (!credited.has(`cashfree:${p.gatewayOrderId}`)) {
        report.anomalies.push({ code: "PURCHASE_WITHOUT_CREDIT", detail: `Successful payment for order ${p.gatewayOrderId} has no coin credit.` });
      }
    }
  }

  for (const e of report.earningsToCreate) {
    report.totals.gross += e.chargedCoins;
    report.totals.commission += e.commission;
    report.totals.teacher += e.teacher;
  }

  if (!options.apply) return report;

  // Anything that writes a ledger row needs the table. Restating upcoming
  // bookings only edits the Booking snapshot, so it may run before the
  // migration: the rate is then right by the time those classes settle.
  const writesLedger =
    report.earningsToCreate.length > 0 ||
    report.payoutsToRecord.length > 0 ||
    (Boolean(options.adjustMismatches) && report.adjustments.length > 0);
  if (!hasLedger && writesLedger) {
    throw new Error("TeacherLedgerEntry does not exist. Apply migration 20261209000200_teacher_earnings_ledger first.");
  }

  // ── Apply: each write is its own small transaction and is idempotent. ──
  for (const e of report.earningsToCreate) {
    const r = await client.$transaction((tx) =>
      syncClassEarning(tx, { teacherId: e.teacherId, bookingId: e.bookingId, classSessionId: e.classSessionId, chargedCoins: e.chargedCoins, commissionPct: e.commissionPct, source: "RECONCILIATION", settledAt: e.settledAt, note: `Backfilled (${e.basis})` })
    );
    if (r.action === "created") report.applied.earnings++;
  }
  if (options.adjustMismatches) {
    for (const a of report.adjustments) {
      const r = await client.$transaction((tx) =>
        syncClassEarning(tx, { teacherId: a.teacherId, bookingId: a.bookingId, classSessionId: a.classSessionId, chargedCoins: a.expectedGross, commissionPct: a.commissionPct, source: "RECONCILIATION", note: "Reconciled to what the class charged" })
      );
      if (r.action !== "unchanged") report.applied.adjustments++;
    }
  }
  for (const p of report.payoutsToRecord) {
    const r = await client.teacherLedgerEntry.createMany({
      data: [{ teacherId: p.teacherId, kind: "PAYOUT", payoutId: p.payoutId, teacherAmount: -p.amount, createdAt: p.createdAt, idempotencyKey: `payout:${p.payoutId}`, source: "RECONCILIATION", note: `Backfilled ${p.status} payout` }],
      skipDuplicates: true,
    });
    report.applied.payouts += r.count;
  }
  if (options.restateUnsettledCommission) {
    for (const r of report.unsettledCommissionRestates) {
      const split = splitRevenue(r.amountPaid, r.toPct);
      // Guarded on the old percentage and an unsettled status, so a booking
      // that settled in the meantime is left exactly as it settled.
      const res = await client.booking.updateMany({
        where: { id: r.bookingId, commissionPct: r.fromPct, status: { in: ["PENDING", "CONFIRMED"] } },
        data: { commissionPct: split.commissionPct, commissionAmount: split.commission, teacherEarnings: split.teacher },
      });
      report.applied.restates += res.count;
    }
  }
  return report;
}

/**
 * After a run, teachers whose recorded payouts exceed what they have earned.
 * Usually a bonus recorded through the payout form: legitimate, but it will
 * hold back that teacher's next earnings until someone looks.
 */
export async function findOverpaidTeachers(client: Tx = db): Promise<Anomaly[]> {
  try {
    const rows = await client.$queryRaw<{ teacherId: string; earned: number; paid: number }[]>`
      SELECT "teacherId",
             COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'), 0)::float8 AS earned,
             COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0)::float8 AS paid
        FROM "TeacherLedgerEntry"
       GROUP BY "teacherId"
      HAVING COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0)
           > COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'), 0)`;
    return rows.map((r) => ({ code: "PAYOUTS_EXCEED_EARNINGS" as const, teacherId: r.teacherId, detail: `Paid out ${r.paid} against ${r.earned} earned.` }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}
