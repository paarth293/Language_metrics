/**
 * What a teacher's earnings screen shows, read from the ledger.
 *
 * One definition shared by the teacher dashboard (their own rows only) and
 * anything that needs the same numbers, so a class cannot be worth one amount
 * on one screen and another on the next.
 *
 * Date rule: a ledger row is dated when it was written, which for a class is
 * when it settled (a backfilled row carries its original settlement time). All
 * range filters, rollups and totals use that same date.
 *
 * Money: signed whole coins, 1 coin = ₹1 (the unit Booking and Payout use).
 * Upcoming classes are an expectation read from the live coin hold; they are
 * never added to the earned, pending or available figures.
 */
import { db } from "@repo/database";
import { splitRevenue } from "@repo/api-contracts";
import type { EarningsBalances } from "./teacher-earnings";

export const EARNINGS_RANGES = ["all", "today", "week", "month", "prev_month", "custom"] as const;
export const EARNINGS_VIEWS = ["all", "completed", "upcoming", "pending", "available", "paid"] as const;
export type EarningsRange = (typeof EARNINGS_RANGES)[number];
export type EarningsView = (typeof EARNINGS_VIEWS)[number];

export const EARNINGS_PAGE_SIZE = 20;
export const EARNINGS_MAX_PAGE_SIZE = 100;
const MAX_CUSTOM_SPAN_MS = 5 * 366 * 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ── Dates (pure) ───────────────────────────────────────────────────────────

export interface PeriodBounds {
  todayStart: Date;
  /** Monday 00:00, as the dashboard and schedule define the week. */
  weekStart: Date;
  monthStart: Date;
  prevMonthStart: Date;
}

/**
 * Local midnight boundaries for a viewer `tzOffsetMinutes` east of UTC (what
 * the browser's `-getTimezoneOffset()` reports), as UTC instants.
 */
export function periodBounds(now: Date, tzOffsetMinutes: number): PeriodBounds {
  const shift = tzOffsetMinutes * 60_000;
  const local = new Date(now.getTime() + shift); // read with getUTC*: wall-clock fields
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  const dayOfWeek = local.getUTCDay(); // 0 = Sunday
  const back = (dayOfWeek + 6) % 7;
  const at = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day) - shift);
  return {
    todayStart: at(y, m, d),
    weekStart: at(y, m, d - back),
    monthStart: at(y, m, 1),
    prevMonthStart: at(y, m - 1, 1),
  };
}

/** [from, to) for a preset or custom range. `null` means unbounded. */
export function resolveEarningsRange(
  range: EarningsRange,
  now: Date,
  tzOffsetMinutes: number,
  custom?: { from?: Date; to?: Date }
): { from: Date | null; to: Date | null } {
  const b = periodBounds(now, tzOffsetMinutes);
  const day = 86_400_000;
  switch (range) {
    case "all":
      return { from: null, to: null };
    case "today":
      return { from: b.todayStart, to: new Date(b.todayStart.getTime() + day) };
    case "week":
      return { from: b.weekStart, to: new Date(b.weekStart.getTime() + 7 * day) };
    case "month": {
      const shift = tzOffsetMinutes * 60_000;
      const local = new Date(now.getTime() + shift);
      return { from: b.monthStart, to: new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - shift) };
    }
    case "prev_month":
      return { from: b.prevMonthStart, to: b.monthStart };
    case "custom":
      return { from: custom?.from ?? null, to: custom?.to ?? null };
  }
}

export interface EarningsQuery {
  range: EarningsRange;
  view: EarningsView;
  tzOffsetMinutes: number;
  from?: Date;
  to?: Date;
  limit: number;
  cursor?: { createdAt: Date; id: string };
}

export function parseEarningsQuery(params: URLSearchParams): { ok: true; query: EarningsQuery } | { ok: false; error: string } {
  const range = (params.get("range") ?? "all") as EarningsRange;
  if (!EARNINGS_RANGES.includes(range)) return { ok: false, error: `range must be one of ${EARNINGS_RANGES.join(", ")}.` };
  const view = (params.get("view") ?? "all") as EarningsView;
  if (!EARNINGS_VIEWS.includes(view)) return { ok: false, error: `view must be one of ${EARNINGS_VIEWS.join(", ")}.` };

  const rawTz = params.get("tz");
  const tz = rawTz === null ? 0 : Number(rawTz);
  if (!Number.isInteger(tz) || Math.abs(tz) > 14 * 60) return { ok: false, error: "tz must be whole minutes east of UTC, within ±14h." };

  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? EARNINGS_PAGE_SIZE : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > EARNINGS_MAX_PAGE_SIZE) {
    return { ok: false, error: `limit must be an integer from 1 to ${EARNINGS_MAX_PAGE_SIZE}.` };
  }

  let from: Date | undefined;
  let to: Date | undefined;
  if (range === "custom") {
    from = new Date(params.get("from") ?? "");
    to = new Date(params.get("to") ?? "");
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return { ok: false, error: "A custom range needs ISO from and to dates." };
    if (to <= from) return { ok: false, error: "to must be after from." };
    if (to.getTime() - from.getTime() > MAX_CUSTOM_SPAN_MS) return { ok: false, error: "A custom range can span at most five years." };
  }

  const before = params.get("before");
  const beforeId = params.get("beforeId");
  let cursor: EarningsQuery["cursor"];
  if (before !== null || beforeId !== null) {
    if (before === null || beforeId === null) return { ok: false, error: "before and beforeId must be sent together." };
    const createdAt = new Date(before);
    if (Number.isNaN(createdAt.getTime())) return { ok: false, error: "before must be an ISO date." };
    if (!UUID.test(beforeId)) return { ok: false, error: "beforeId must be a UUID." };
    cursor = { createdAt, id: beforeId };
  }
  return { ok: true, query: { range, view, tzOffsetMinutes: tz, from, to, limit, cursor } };
}

// ── Summary: balances, rollups and upcoming, in one statement ──────────────

export interface EarningsSummary {
  balances: EarningsBalances & { upcoming: { classes: number; gross: number; commission: number; teacher: number } };
  rollups: Record<"today" | "week" | "month" | "lifetime", { earned: number; classes: number }>;
}

interface SummaryRow {
  totalEarned: number; pending: number; paidOut: number; gross: number; commission: number;
  lifetimeClasses: number; todayEarned: number; todayClasses: number; weekEarned: number; weekClasses: number;
  monthEarned: number; monthClasses: number; upClasses: number; upGross: number; upCommission: number;
}

/**
 * Everything the earnings cards show, from one round trip. The definitions
 * match `summarizeLedger` (balances) and `splitRevenue` (upcoming: the same
 * half-up rounding, per class) and the tests pin both.
 *
 *   available = max(0, earned - pending - paidOut); anything above that is a
 *   real overpayment and is reported as `overpaid` rather than hidden.
 *   upcoming  = classes whose coins are HELD for a SCHEDULED/ONGOING,
 *   non-cancelled booking: paid for, not yet taught, never in a balance.
 */
export async function getEarningsSummary(teacherId: string, tzOffsetMinutes = 0, now: Date = new Date()): Promise<EarningsSummary> {
  const b = periodBounds(now, tzOffsetMinutes);
  const nextMonth = resolveEarningsRange("month", now, tzOffsetMinutes).to!;
  const rows = await db.$queryRaw<SummaryRow[]>`
    WITH l AS (
      SELECT kind, "grossAmount", "commissionAmount", "teacherAmount", "availableAt", "createdAt"
        FROM "TeacherLedgerEntry" WHERE "teacherId" = ${teacherId}::uuid
    ),
    up AS (
      SELECT sb."heldCoins" AS h, bk."commissionPct" AS p
        FROM "SessionBilling" sb
        JOIN "ClassSession" s ON s.id = sb."classSessionId"
        JOIN "Booking" bk ON bk.id = s."bookingId"
       WHERE sb."teacherId" = ${teacherId}::uuid AND sb.status = 'HELD'
         AND s.status IN ('SCHEDULED', 'ONGOING') AND bk.status <> 'CANCELLED'
    )
    SELECT
      (SELECT COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'), 0)::float8 FROM l) AS "totalEarned",
      (SELECT COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT' AND "availableAt" > (${now}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 FROM l) AS "pending",
      (SELECT COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0)::float8 FROM l) AS "paidOut",
      (SELECT COALESCE(SUM("grossAmount"), 0)::float8 FROM l) AS "gross",
      (SELECT COALESCE(SUM("commissionAmount"), 0)::float8 FROM l) AS "commission",
      (SELECT COUNT(*) FILTER (WHERE kind = 'CLASS_EARNING')::int FROM l) AS "lifetimeClasses",
      (SELECT COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT' AND "createdAt" >= (${b.todayStart}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 FROM l) AS "todayEarned",
      (SELECT COUNT(*) FILTER (WHERE kind = 'CLASS_EARNING' AND "createdAt" >= (${b.todayStart}::timestamptz AT TIME ZONE 'UTC'))::int FROM l) AS "todayClasses",
      (SELECT COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT' AND "createdAt" >= (${b.weekStart}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 FROM l) AS "weekEarned",
      (SELECT COUNT(*) FILTER (WHERE kind = 'CLASS_EARNING' AND "createdAt" >= (${b.weekStart}::timestamptz AT TIME ZONE 'UTC'))::int FROM l) AS "weekClasses",
      (SELECT COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT' AND "createdAt" >= (${b.monthStart}::timestamptz AT TIME ZONE 'UTC') AND "createdAt" < (${nextMonth}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 FROM l) AS "monthEarned",
      (SELECT COUNT(*) FILTER (WHERE kind = 'CLASS_EARNING' AND "createdAt" >= (${b.monthStart}::timestamptz AT TIME ZONE 'UTC') AND "createdAt" < (${nextMonth}::timestamptz AT TIME ZONE 'UTC'))::int FROM l) AS "monthClasses",
      (SELECT COUNT(*)::int FROM up) AS "upClasses",
      (SELECT COALESCE(SUM(h), 0)::float8 FROM up) AS "upGross",
      (SELECT COALESCE(SUM((h * p + 50) / 100), 0)::float8 FROM up) AS "upCommission"
  `;
  const r = rows[0];
  if (!r) throw new Error("Earnings summary returned no row.");
  const raw = r.totalEarned - r.pending - r.paidOut;
  return {
    balances: {
      totalEarned: r.totalEarned,
      pending: r.pending,
      paidOut: r.paidOut,
      available: Math.max(0, raw),
      overpaid: Math.max(0, -raw),
      gross: r.gross,
      commission: r.commission,
      upcoming: { classes: r.upClasses, gross: r.upGross, commission: r.upCommission, teacher: r.upGross - r.upCommission },
    },
    rollups: {
      today: { earned: r.todayEarned, classes: r.todayClasses },
      week: { earned: r.weekEarned, classes: r.weekClasses },
      month: { earned: r.monthEarned, classes: r.monthClasses },
      lifetime: { earned: r.totalEarned, classes: r.lifetimeClasses },
    },
  };
}

// ── Report ─────────────────────────────────────────────────────────────────

/**
 * PAYOUT_RESERVED: money set aside for a payout an admin has not confirmed yet.
 * PAID_OUT: an admin confirmed the transfer. PAYOUT_VOID: the payout this debit
 * belonged to failed or was cancelled (a PAYOUT_RETURNED row gives it back).
 */
export type EarningStatus = "PENDING" | "AVAILABLE" | "REVERSED" | "ADJUSTED" | "PAYOUT_RESERVED" | "PAID_OUT" | "PAYOUT_VOID" | "PAYOUT_RETURNED";
export type RefundStatus = "NONE" | "PARTIAL" | "FULL";

export interface EarningsHistoryRow {
  id: string;
  kind: "CLASS_EARNING" | "REVERSAL" | "ADJUSTMENT" | "PAYOUT";
  studentName: string | null;
  classDate: Date | null;
  bookingId: string | null;
  classSessionId: string | null;
  /** The class's coin settlement (`settle:<session>`), or the payout id. */
  transactionRef: string | null;
  /** When the student's coins for this class were captured. */
  paymentDate: Date;
  gross: number;
  commissionPct: number;
  commission: number;
  teacher: number;
  /** What happened to the student's payment for this class. */
  paymentStatus: string | null;
  earningStatus: EarningStatus;
  refundStatus: RefundStatus;
  availableAt: Date | null;
  note: string | null;
}

export interface UpcomingClassRow {
  classSessionId: string;
  bookingId: string;
  studentName: string | null;
  scheduledStart: Date;
  status: string;
  gross: number;
  commissionPct: number;
  commission: number;
  teacher: number;
}

export interface TeacherEarningsReport extends EarningsSummary {
  /** Totals for exactly the rows the current filters select. */
  period: { range: EarningsRange; view: EarningsView; from: Date | null; to: Date | null; gross: number; commission: number; earned: number; paidOut: number; classes: number };
  history: { rows: EarningsHistoryRow[]; hasMore: boolean; nextCursor: { before: string; beforeId: string } | null };
  upcomingClasses: UpcomingClassRow[];
}

interface AggregateRow {
  pGross: number;
  pCommission: number;
  pEarned: number;
  pPaidOut: number;
  pClasses: number;
}

interface HistoryRaw {
  id: string;
  kind: EarningsHistoryRow["kind"];
  bookingId: string | null;
  classSessionId: string | null;
  payoutId: string | null;
  grossAmount: number;
  commissionPct: number;
  commissionAmount: number;
  teacherAmount: number;
  availableAt: Date | null;
  createdAt: Date;
  note: string | null;
  studentName: string | null;
  scheduledStart: Date | null;
  billingStatus: string | null;
  reversedGross: number | null;
  payoutStatus: string | null;
}

/** The status a row is shown with. Pure, so the labels are pinned by tests. */
export function earningStatusOf(
  kind: EarningsHistoryRow["kind"],
  teacherAmount: number,
  availableAt: Date | null,
  now: Date,
  payoutStatus: string | null = null
): EarningStatus {
  if (kind === "PAYOUT") {
    if (teacherAmount > 0) return "PAYOUT_RETURNED";
    if (payoutStatus === "PENDING" || payoutStatus === "PROCESSING") return "PAYOUT_RESERVED";
    if (payoutStatus === "FAILED" || payoutStatus === "CANCELLED") return "PAYOUT_VOID";
    return "PAID_OUT"; // PAID, or a payout from before payout statuses were tracked on the ledger
  }
  if (kind === "REVERSAL") return "REVERSED";
  if (kind === "ADJUSTMENT") return "ADJUSTED";
  return availableAt && availableAt.getTime() > now.getTime() ? "PENDING" : "AVAILABLE";
}

export function refundStatusOf(grossAmount: number, reversedGross: number | null): RefundStatus {
  const reversed = reversedGross ?? 0;
  if (reversed <= 0 || grossAmount <= 0) return "NONE";
  return reversed >= grossAmount ? "FULL" : "PARTIAL";
}

export async function getTeacherEarningsReport(teacherId: string, q: EarningsQuery, now: Date = new Date()): Promise<TeacherEarningsReport> {
  const { from, to } = resolveEarningsRange(q.range, now, q.tzOffsetMinutes, { from: q.from, to: q.to });
  const showLedger = q.view !== "upcoming";

  // The filtered totals, with the same predicate the history query uses, so
  // the totals always describe exactly the rows listed.
  const aggregates = await db.$queryRaw<AggregateRow[]>`
    SELECT
      COALESCE(SUM("grossAmount"), 0)::float8 AS "pGross",
      COALESCE(SUM("commissionAmount"), 0)::float8 AS "pCommission",
      COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT'), 0)::float8 AS "pEarned",
      COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0)::float8 AS "pPaidOut",
      (COUNT(*) FILTER (WHERE kind = 'CLASS_EARNING'))::int AS "pClasses"
      FROM "TeacherLedgerEntry"
     WHERE "teacherId" = ${teacherId}::uuid
       AND ${showLedger}::boolean
       AND (${q.view}::text = 'all'
         OR (${q.view}::text = 'completed' AND kind <> 'PAYOUT')
         OR (${q.view}::text = 'pending'   AND kind <> 'PAYOUT' AND "availableAt" >  (${now}::timestamptz AT TIME ZONE 'UTC'))
         OR (${q.view}::text = 'available' AND kind <> 'PAYOUT' AND "availableAt" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
         OR (${q.view}::text = 'paid'      AND kind = 'PAYOUT'))
       AND (${from}::timestamptz IS NULL OR "createdAt" >= (${from}::timestamptz AT TIME ZONE 'UTC'))
       AND (${to}::timestamptz   IS NULL OR "createdAt" <  (${to}::timestamptz   AT TIME ZONE 'UTC'))
  `;
  const agg = aggregates[0];
  if (!agg) throw new Error("Earnings aggregate returned no row.");

  const summary = await getEarningsSummary(teacherId, q.tzOffsetMinutes, now);

  let rows: EarningsHistoryRow[] = [];
  let hasMore = false;
  let nextCursor: TeacherEarningsReport["history"]["nextCursor"] = null;
  if (showLedger) {
    const raw = await db.$queryRaw<HistoryRaw[]>`
      SELECT e.id, e.kind::text AS kind, e."bookingId", e."classSessionId", e."payoutId",
             e."grossAmount", e."commissionPct", e."commissionAmount", e."teacherAmount",
             e."availableAt", e."createdAt", e.note,
             st.name AS "studentName", s."scheduledStart", sb.status::text AS "billingStatus",
             CASE WHEN e.kind = 'CLASS_EARNING' THEN
               (SELECT COALESCE(-SUM(r."grossAmount"), 0)::int FROM "TeacherLedgerEntry" r
                 WHERE r."classSessionId" = e."classSessionId" AND r.kind = 'REVERSAL')
             END AS "reversedGross",
             po.status::text AS "payoutStatus"
        FROM "TeacherLedgerEntry" e
        LEFT JOIN "Payout" po ON po.id = e."payoutId"
        LEFT JOIN "ClassSession" s ON s.id = e."classSessionId"
        LEFT JOIN "Booking" bk ON bk.id = e."bookingId"
        LEFT JOIN "StudentProfile" st ON st."userId" = bk."studentId"
        LEFT JOIN "SessionBilling" sb ON sb."classSessionId" = e."classSessionId"
       WHERE e."teacherId" = ${teacherId}::uuid
         AND (${q.view}::text = 'all'
           OR (${q.view}::text = 'completed' AND e.kind <> 'PAYOUT')
           OR (${q.view}::text = 'pending'   AND e.kind <> 'PAYOUT' AND e."availableAt" >  (${now}::timestamptz AT TIME ZONE 'UTC'))
           OR (${q.view}::text = 'available' AND e.kind <> 'PAYOUT' AND e."availableAt" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
           OR (${q.view}::text = 'paid'      AND e.kind = 'PAYOUT'))
         AND (${from}::timestamptz IS NULL OR e."createdAt" >= (${from}::timestamptz AT TIME ZONE 'UTC'))
         AND (${to}::timestamptz   IS NULL OR e."createdAt" <  (${to}::timestamptz   AT TIME ZONE 'UTC'))
         AND (${q.cursor?.createdAt ?? null}::timestamptz IS NULL
              OR (e."createdAt", e.id) < ((${q.cursor?.createdAt ?? null}::timestamptz AT TIME ZONE 'UTC'), ${q.cursor?.id ?? null}::uuid))
       ORDER BY e."createdAt" DESC, e.id DESC
       LIMIT ${q.limit + 1}
    `;
    hasMore = raw.length > q.limit;
    const page = raw.slice(0, q.limit);
    rows = page.map((r) => ({
      id: r.id,
      kind: r.kind,
      studentName: r.studentName,
      classDate: r.scheduledStart,
      bookingId: r.bookingId,
      classSessionId: r.classSessionId,
      transactionRef: r.classSessionId ? `settle:${r.classSessionId}` : r.payoutId,
      paymentDate: r.createdAt,
      gross: r.grossAmount,
      commissionPct: r.commissionPct,
      commission: r.commissionAmount,
      teacher: r.teacherAmount,
      paymentStatus: r.billingStatus,
      earningStatus: earningStatusOf(r.kind, r.teacherAmount, r.availableAt, now, r.payoutStatus),
      refundStatus: r.kind === "CLASS_EARNING" ? refundStatusOf(r.grossAmount, r.reversedGross) : "NONE",
      availableAt: r.availableAt,
      note: r.note,
    }));
    const last = page[page.length - 1];
    nextCursor = hasMore && last ? { before: last.createdAt.toISOString(), beforeId: last.id } : null;
  }

  // Upcoming: paid-for, not yet taught. Listed (bounded) only when asked, with
  // the same date range applied to the class's start time.
  let upcomingClasses: UpcomingClassRow[] = [];
  if (q.view === "upcoming") {
    const raw = await db.$queryRaw<{ classSessionId: string; bookingId: string; studentName: string | null; scheduledStart: Date; status: string; heldCoins: number; commissionPct: number }[]>`
      SELECT s.id AS "classSessionId", s."bookingId", st.name AS "studentName", s."scheduledStart",
             s.status::text AS status, sb."heldCoins", bk."commissionPct"
        FROM "SessionBilling" sb
        JOIN "ClassSession" s ON s.id = sb."classSessionId"
        JOIN "Booking" bk ON bk.id = s."bookingId"
        LEFT JOIN "StudentProfile" st ON st."userId" = bk."studentId"
       WHERE sb."teacherId" = ${teacherId}::uuid
         AND sb.status = 'HELD' AND s.status IN ('SCHEDULED', 'ONGOING') AND bk.status <> 'CANCELLED'
         AND (${from}::timestamptz IS NULL OR s."scheduledStart" >= (${from}::timestamptz AT TIME ZONE 'UTC'))
         AND (${to}::timestamptz   IS NULL OR s."scheduledStart" <  (${to}::timestamptz   AT TIME ZONE 'UTC'))
       ORDER BY s."scheduledStart" ASC
       LIMIT ${EARNINGS_MAX_PAGE_SIZE}
    `;
    upcomingClasses = raw.map((r) => {
      const split = splitRevenue(r.heldCoins, r.commissionPct);
      return { classSessionId: r.classSessionId, bookingId: r.bookingId, studentName: r.studentName, scheduledStart: r.scheduledStart, status: r.status, gross: split.gross, commissionPct: split.commissionPct, commission: split.commission, teacher: split.teacher };
    });
  }

  return {
    balances: summary.balances,
    rollups: summary.rollups,
    period:
      q.view === "upcoming"
        ? {
            range: q.range, view: q.view, from, to,
            gross: upcomingClasses.reduce((n, r) => n + r.gross, 0),
            commission: upcomingClasses.reduce((n, r) => n + r.commission, 0),
            earned: upcomingClasses.reduce((n, r) => n + r.teacher, 0),
            paidOut: 0,
            classes: upcomingClasses.length,
          }
        : { range: q.range, view: q.view, from, to, gross: agg.pGross, commission: agg.pCommission, earned: agg.pEarned, paidOut: agg.pPaidOut, classes: agg.pClasses },
    history: { rows, hasMore, nextCursor },
    upcomingClasses,
  };
}
