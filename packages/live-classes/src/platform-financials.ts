/**
 * The admin's view of the money, from the same ledger the teachers read.
 *
 * Two kinds of money live here and are kept apart on purpose:
 *   - Cash: what students paid the gateway for coins (`Payment`, INR paise),
 *     what was refunded, what failed. A coin purchase is not revenue yet: coins
 *     can sit unspent for months.
 *   - Class money: what students' coins were charged for taught classes, split
 *     into the platform's commission and the teachers' earnings
 *     (`TeacherLedgerEntry`, coins, 1 coin = ₹1). Commission exists only here.
 *
 * `checks` are the reconciliation: each is a difference that must be zero.
 * Anything else means two records of the same transaction disagree.
 */
import { db } from "@repo/database";

export interface PlatformFinancials {
  cash: {
    /** Successful payments, paise. */
    studentPaymentsPaise: number;
    refundedPaise: number;
    failedCount: number;
    failedPaise: number;
  };
  classMoney: {
    /** Coins charged for taught classes, net of reversals. */
    gross: number;
    /** The platform's share of `gross`. */
    commission: number;
    /** Teachers' share of `gross`: everything ever earned, net of reversals. */
    teacherEarned: number;
    /** Earned but still inside the hold period. */
    pending: number;
    /** Released and unpaid, summed per teacher (never below 0 for any one). */
    available: number;
    paidOut: number;
    /** Gross given back through reversals. */
    reversedGross: number;
    /** Paid out beyond what a teacher had available, summed per teacher. */
    overpaid: number;
    teachersWithEarnings: number;
  };
  payouts: { pending: number; processing: number; paid: number; failed: number };
  checks: {
    /** gross - commission - teacherEarned. Always 0: every row splits exactly. */
    splitDrift: number;
    /** Settled-class coins that the billing rows say were charged minus what the ledger holds. */
    classChargeVsLedger: number;
    /** Payout rows that count (pending, processing, paid) minus the ledger's paid-out figure. */
    payoutsVsLedger: number;
    /** Taught classes that were charged but have no ledger row. */
    unreconciledClasses: number;
    unreconciledCoins: number;
  };
}

interface Row {
  studentPaymentsPaise: number; refundedPaise: number; failedCount: number; failedPaise: number;
  gross: number; commission: number; teacherEarned: number; pending: number; available: number;
  paidOut: number; reversedGross: number; overpaid: number; teachers: number;
  payoutPending: number; payoutProcessing: number; payoutPaid: number; payoutFailed: number;
  billingCharged: number; unreconciledClasses: number; unreconciledCoins: number;
}

export async function getPlatformFinancials(now: Date = new Date()): Promise<PlatformFinancials> {
  const rows = await db.$queryRaw<Row[]>`
    WITH t AS (
      SELECT "teacherId",
             COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'), 0) AS earned,
             COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'
               AND "availableAt" > (${now}::timestamptz AT TIME ZONE 'UTC')), 0) AS pending,
             COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0) AS paid
        FROM "TeacherLedgerEntry" GROUP BY "teacherId"
    )
    SELECT
      (SELECT COALESCE(SUM(amount), 0)::float8 FROM "Payment" WHERE status = 'SUCCESS' AND ("razorpayPaymentId" IS NULL OR "razorpayPaymentId" NOT LIKE 'refund:%')) AS "studentPaymentsPaise",
      (SELECT COALESCE(SUM(amount), 0)::float8 FROM "Payment" WHERE status = 'REFUNDED' AND "razorpayPaymentId" LIKE 'refund:%') AS "refundedPaise",
      (SELECT COUNT(*)::int FROM "Payment" WHERE status = 'FAILED' AND ("razorpayPaymentId" IS NULL OR "razorpayPaymentId" NOT LIKE 'refund:%')) AS "failedCount",
      (SELECT COALESCE(SUM(amount), 0)::float8 FROM "Payment" WHERE status = 'FAILED' AND ("razorpayPaymentId" IS NULL OR "razorpayPaymentId" NOT LIKE 'refund:%')) AS "failedPaise",
      (SELECT COALESCE(SUM("grossAmount"), 0)::float8 FROM "TeacherLedgerEntry") AS "gross",
      (SELECT COALESCE(SUM("commissionAmount"), 0)::float8 FROM "TeacherLedgerEntry") AS "commission",
      (SELECT COALESCE(SUM(earned), 0)::float8 FROM t) AS "teacherEarned",
      (SELECT COALESCE(SUM(pending), 0)::float8 FROM t) AS "pending",
      (SELECT COALESCE(SUM(GREATEST(0, earned - pending - paid)), 0)::float8 FROM t) AS "available",
      (SELECT COALESCE(SUM(paid), 0)::float8 FROM t) AS "paidOut",
      (SELECT COALESCE(-SUM("grossAmount") FILTER (WHERE kind = 'REVERSAL'), 0)::float8 FROM "TeacherLedgerEntry") AS "reversedGross",
      (SELECT COALESCE(SUM(GREATEST(0, paid + pending - earned)), 0)::float8 FROM t) AS "overpaid",
      (SELECT COUNT(*)::int FROM t) AS "teachers",
      (SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'PENDING'), 0)::float8 FROM "Payout") AS "payoutPending",
      (SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'PROCESSING'), 0)::float8 FROM "Payout") AS "payoutProcessing",
      (SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'PAID'), 0)::float8 FROM "Payout") AS "payoutPaid",
      (SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'FAILED'), 0)::float8 FROM "Payout") AS "payoutFailed",
      (SELECT COALESCE(SUM("chargedCoins"), 0)::float8 FROM "SessionBilling" WHERE status = 'SETTLED') AS "billingCharged",
      (SELECT COUNT(*)::int FROM "SessionBilling" sb
        WHERE sb.status = 'SETTLED' AND sb."chargedCoins" > 0
          AND NOT EXISTS (SELECT 1 FROM "TeacherLedgerEntry" e WHERE e."classSessionId" = sb."classSessionId" AND e.kind = 'CLASS_EARNING')) AS "unreconciledClasses",
      (SELECT COALESCE(SUM(sb."chargedCoins"), 0)::float8 FROM "SessionBilling" sb
        WHERE sb.status = 'SETTLED' AND sb."chargedCoins" > 0
          AND NOT EXISTS (SELECT 1 FROM "TeacherLedgerEntry" e WHERE e."classSessionId" = sb."classSessionId" AND e.kind = 'CLASS_EARNING')) AS "unreconciledCoins"
  `;
  const r = rows[0];
  if (!r) throw new Error("Platform financials returned no row.");
  return {
    cash: { studentPaymentsPaise: r.studentPaymentsPaise, refundedPaise: r.refundedPaise, failedCount: r.failedCount, failedPaise: r.failedPaise },
    classMoney: {
      gross: r.gross, commission: r.commission, teacherEarned: r.teacherEarned, pending: r.pending, available: r.available,
      paidOut: r.paidOut, reversedGross: r.reversedGross, overpaid: r.overpaid, teachersWithEarnings: r.teachers,
    },
    payouts: { pending: r.payoutPending, processing: r.payoutProcessing, paid: r.payoutPaid, failed: r.payoutFailed },
    checks: {
      splitDrift: r.gross - r.commission - r.teacherEarned,
      // Classes with no ledger row are the reconciliation's job, so only the
      // classes that DO have one are compared here. Billing keeps what the
      // student was originally charged; the ledger nets reversals, so they are
      // added back before comparing.
      classChargeVsLedger: r.billingCharged - r.unreconciledCoins - (r.gross + r.reversedGross),
      payoutsVsLedger: r.payoutPending + r.payoutProcessing + r.payoutPaid - r.paidOut,
      unreconciledClasses: r.unreconciledClasses,
      unreconciledCoins: r.unreconciledCoins,
    },
  };
}
