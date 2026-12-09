/**
 * Read models for payouts: what the teacher sees, what an admin sees per
 * teacher, and the finance report. Every figure comes from the same two
 * sources (the earnings ledger and the Payout table) with one definition each,
 * so the teacher dashboard, the admin teacher profile and the report cannot
 * disagree.
 *
 *   lifetime earnings   Σ teacher share of settled classes, net of reversals
 *   available           lifetime - still held - reserved/paid (never below 0)
 *   received            Σ Payout.amount where status = PAID (a person confirmed it)
 *   pending payout      Σ Payout.amount where status = PENDING or PROCESSING
 *   platform commission Σ commission on those same classes
 *
 * `available + pending payout + received` = `lifetime earnings` (minus any
 * earnings still in a hold period), and `reconcile` proves the ledger and the
 * Payout table agree.
 */
import { db, Prisma } from "@repo/database";
import { getEarningsBalances } from "./teacher-earnings";
import { destinationLabel, toView, type PaymentDetailsView } from "./payment-details";

export interface TeacherMoneyCards {
  lifetimeEarnings: number;
  availableForPayout: number;
  totalReceived: number;
  pendingPayout: number;
  totalCommission: number;
  /** Earned but not yet withdrawable (inside a hold period). Normally 0. */
  held: number;
}

/** The five cards, from one ledger query and one payout query. */
export async function getTeacherMoneyCards(teacherId: string, now: Date = new Date()): Promise<TeacherMoneyCards> {
  const [balances, groups] = await Promise.all([
    getEarningsBalances(teacherId, now),
    db.payout.groupBy({
      by: ["status"],
      where: { teacherId, status: { in: ["PAID", "PENDING", "PROCESSING"] } },
      _sum: { amount: true },
    }),
  ]);
  const sum = (s: string) => groups.find((g) => g.status === s)?._sum.amount ?? 0;
  return {
    lifetimeEarnings: balances.totalEarned,
    availableForPayout: balances.available,
    totalReceived: sum("PAID"),
    pendingPayout: sum("PENDING") + sum("PROCESSING"),
    totalCommission: balances.commission,
    held: balances.pending,
  };
}

// ── teacher payout history (the teacher's own screen and the admin profile) ──

export interface PayoutHistoryRow {
  id: string;
  payoutReference: string | null;
  amount: number;
  status: "PENDING" | "PROCESSING" | "PAID" | "FAILED" | "CANCELLED";
  methodLabel: string | null;
  destinationMasked: string | null;
  utr: string | null;
  paidAt: Date | null;
  createdAt: Date;
  receiptNumber: string | null;
  hasReceipt: boolean;
  failureReason: string | null;
}

const methodText = (m: string | null) => (m === "UPI" ? "UPI" : m === "BANK_TRANSFER" ? "Bank transfer" : null);

export async function listTeacherPayouts(teacherId: string, limit = 50): Promise<PayoutHistoryRow[]> {
  const rows = await db.payout.findMany({ where: { teacherId }, orderBy: { createdAt: "desc" }, take: Math.min(Math.max(limit, 1), 200) });
  return rows.map((p) => ({
    id: p.id,
    payoutReference: p.payoutReference,
    amount: p.amount,
    status: p.status,
    methodLabel: methodText(p.paymentMethod),
    destinationMasked: p.destinationMasked,
    // The UTR is shown to the teacher only once the payout is PAID, never a draft value.
    utr: p.status === "PAID" ? p.transactionRef : null,
    paidAt: p.paidAt,
    createdAt: p.createdAt,
    receiptNumber: p.status === "PAID" ? p.receiptNumber : null,
    hasReceipt: p.status === "PAID" && Boolean(p.receiptNumber),
    // The reason is for the admin; a teacher only needs to know it did not go through.
    failureReason: p.failureReason,
  }));
}

// ── admin: many teachers at once ─────────────────────────────────────────

export interface TeacherFinancialRow {
  teacherId: string;
  lifetimeEarnings: number;
  available: number;
  received: number;
  pendingPayout: number;
  detailsStatus: PaymentDetailsView["status"];
}

/** For a page of teachers (list view): one grouped query, never one per teacher. */
export async function getTeacherFinancialRows(teacherIds: string[], now: Date = new Date()): Promise<Map<string, TeacherFinancialRow>> {
  const out = new Map<string, TeacherFinancialRow>();
  if (teacherIds.length === 0) return out;
  const rows = await db.$queryRaw<
    Array<{ teacherId: string; earned: number; held: number; reserved: number; received: number; inFlight: number; detailsStatus: string | null }>
  >`
    SELECT t."userId" AS "teacherId",
      COALESCE((SELECT SUM(l."teacherAmount") FILTER (WHERE l.kind <> 'PAYOUT') FROM "TeacherLedgerEntry" l WHERE l."teacherId" = t."userId"), 0)::float8 AS "earned",
      COALESCE((SELECT SUM(l."teacherAmount") FILTER (WHERE l.kind <> 'PAYOUT' AND l."availableAt" > (${now}::timestamptz AT TIME ZONE 'UTC')) FROM "TeacherLedgerEntry" l WHERE l."teacherId" = t."userId"), 0)::float8 AS "held",
      COALESCE((SELECT -SUM(l."teacherAmount") FILTER (WHERE l.kind = 'PAYOUT') FROM "TeacherLedgerEntry" l WHERE l."teacherId" = t."userId"), 0)::float8 AS "reserved",
      COALESCE((SELECT SUM(p.amount) FILTER (WHERE p.status = 'PAID') FROM "Payout" p WHERE p."teacherId" = t."userId"), 0)::float8 AS "received",
      COALESCE((SELECT SUM(p.amount) FILTER (WHERE p.status IN ('PENDING','PROCESSING')) FROM "Payout" p WHERE p."teacherId" = t."userId"), 0)::float8 AS "inFlight",
      (SELECT d.status::text FROM "TeacherPaymentDetails" d WHERE d."teacherId" = t."userId") AS "detailsStatus"
    FROM "TeacherProfile" t
    WHERE t."userId" = ANY(${teacherIds}::uuid[])
  `;
  for (const r of rows) {
    out.set(r.teacherId, {
      teacherId: r.teacherId,
      lifetimeEarnings: r.earned,
      available: Math.max(0, r.earned - r.held - r.reserved),
      received: r.received,
      pendingPayout: r.inFlight,
      detailsStatus: (r.detailsStatus ?? "NOT_SUBMITTED") as PaymentDetailsView["status"],
    });
  }
  return out;
}

// ── admin: who can be paid right now ─────────────────────────────────────

export interface PayableTeacher {
  teacherId: string;
  name: string;
  email: string;
  available: number;
  pendingPayout: number;
  detailsStatus: PaymentDetailsView["status"];
  detailsVersion: number | null;
  methodLabel: string | null;
  destinationMasked: string | null;
  /** Only an approved teacher with verified details can be paid. */
  canPay: boolean;
}

/** Approved teachers with something available. Includes those whose details are not verified, flagged canPay=false, so an admin sees why a payout is blocked. */
export async function listPayableTeachers(now: Date = new Date()): Promise<PayableTeacher[]> {
  const candidates = await db.$queryRaw<Array<{ teacherId: string }>>`
    SELECT t."userId" AS "teacherId"
      FROM "TeacherProfile" t
     WHERE t.status = 'APPROVED'
       AND EXISTS (SELECT 1 FROM "TeacherLedgerEntry" l WHERE l."teacherId" = t."userId")
  `;
  const ids = candidates.map((c) => c.teacherId);
  if (ids.length === 0) return [];
  const [fin, teachers, details] = await Promise.all([
    getTeacherFinancialRows(ids, now),
    db.teacherProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, name: true, user: { select: { email: true } } } }),
    db.teacherPaymentDetails.findMany({ where: { teacherId: { in: ids } } }),
  ]);
  const byDetails = new Map(details.map((d) => [d.teacherId, d]));
  return teachers
    .map((t) => {
      const f = fin.get(t.userId);
      const d = byDetails.get(t.userId) ?? null;
      const view = toView(d);
      return {
        teacherId: t.userId,
        name: t.name,
        email: t.user.email,
        available: f?.available ?? 0,
        pendingPayout: f?.pendingPayout ?? 0,
        detailsStatus: view.status,
        detailsVersion: view.version,
        methodLabel: methodText(view.preferredMethod),
        destinationMasked: d ? destinationLabel(d) : null,
        canPay: view.status === "VERIFIED",
      };
    })
    .filter((t) => t.available > 0 || t.pendingPayout > 0)
    .sort((a, b) => b.available - a.available);
}

// ── admin: the report ────────────────────────────────────────────────────

export const PAYOUT_STATUSES = ["PENDING", "PROCESSING", "PAID", "FAILED", "CANCELLED"] as const;
export const PAYOUT_METHODS = ["BANK_TRANSFER", "UPI"] as const;

export interface PayoutReportFilters {
  from?: Date;
  /** Exclusive upper bound. */
  to?: Date;
  teacherId?: string;
  status?: (typeof PAYOUT_STATUSES)[number];
  method?: (typeof PAYOUT_METHODS)[number];
  limit?: number;
  offset?: number;
}

export interface PayoutReportRow extends PayoutHistoryRow {
  teacherId: string;
  teacherName: string;
  teacherEmail: string;
}

export interface PayoutReport {
  rows: PayoutReportRow[];
  total: number;
  /** Over the rows the filters select, not just this page. */
  summary: Record<(typeof PAYOUT_STATUSES)[number], { count: number; amount: number }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reportWhere(f: PayoutReportFilters): Prisma.PayoutWhereInput {
  if (f.teacherId && !UUID.test(f.teacherId)) throw new Error("teacherId must be a UUID.");
  return {
    // The manual workflow only: legacy rows without a reference are not part of this report's money.
    ...(f.teacherId ? { teacherId: f.teacherId } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.method ? { paymentMethod: f.method } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
  };
}

export async function getPayoutReport(f: PayoutReportFilters = {}): Promise<PayoutReport> {
  const where = reportWhere(f);
  const take = Math.min(Math.max(f.limit ?? 50, 1), 500);
  const [rows, total, groups] = await Promise.all([
    db.payout.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip: Math.max(f.offset ?? 0, 0),
      include: { teacher: { select: { name: true, user: { select: { email: true } } } } },
    }),
    db.payout.count({ where }),
    db.payout.groupBy({ by: ["status"], where, _count: { _all: true }, _sum: { amount: true } }),
  ]);
  const summary = Object.fromEntries(PAYOUT_STATUSES.map((s) => [s, { count: 0, amount: 0 }])) as PayoutReport["summary"];
  for (const g of groups) summary[g.status] = { count: g._count._all, amount: g._sum.amount ?? 0 };
  return {
    rows: rows.map((p) => ({
      id: p.id,
      teacherId: p.teacherId,
      teacherName: p.teacher.name,
      teacherEmail: p.teacher.user.email,
      payoutReference: p.payoutReference,
      amount: p.amount,
      status: p.status,
      methodLabel: methodText(p.paymentMethod),
      destinationMasked: p.destinationMasked,
      utr: p.transactionRef,
      paidAt: p.paidAt,
      createdAt: p.createdAt,
      receiptNumber: p.receiptNumber,
      hasReceipt: p.status === "PAID" && Boolean(p.receiptNumber),
      failureReason: p.failureReason,
    })),
    total,
    summary,
  };
}

export interface PlatformPayoutPosition {
  /** What the platform owes teachers right now: Σ available balances. */
  liability: number;
  paid: number;
  inFlight: number;
  failed: number;
  commissionEarned: number;
  /** Ledger debits vs Payout rows that should be debited (PENDING + PROCESSING + PAID). */
  ledgerPayouts: number;
  payoutRows: number;
  difference: number;
  reconciled: boolean;
}

/** One-line proof that the ledger and the Payout table tell the same story, plus the headline numbers. */
export async function getPlatformPayoutPosition(now: Date = new Date()): Promise<PlatformPayoutPosition> {
  const rows = await db.$queryRaw<
    Array<{ earned: number; held: number; reserved: number; commission: number; paid: number; inFlight: number; failed: number; reservedByRows: number }>
  >`
    SELECT
      COALESCE((SELECT SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT') FROM "TeacherLedgerEntry"), 0)::float8 AS "earned",
      COALESCE((SELECT SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT' AND "availableAt" > (${now}::timestamptz AT TIME ZONE 'UTC')) FROM "TeacherLedgerEntry"), 0)::float8 AS "held",
      COALESCE((SELECT -SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT') FROM "TeacherLedgerEntry"), 0)::float8 AS "reserved",
      COALESCE((SELECT SUM("commissionAmount") FROM "TeacherLedgerEntry"), 0)::float8 AS "commission",
      COALESCE((SELECT SUM(amount) FILTER (WHERE status = 'PAID') FROM "Payout"), 0)::float8 AS "paid",
      COALESCE((SELECT SUM(amount) FILTER (WHERE status IN ('PENDING','PROCESSING')) FROM "Payout"), 0)::float8 AS "inFlight",
      COALESCE((SELECT SUM(amount) FILTER (WHERE status = 'FAILED') FROM "Payout"), 0)::float8 AS "failed",
      COALESCE((SELECT SUM(amount) FILTER (WHERE status IN ('PENDING','PROCESSING','PAID')) FROM "Payout"), 0)::float8 AS "reservedByRows"
  `;
  const r = rows[0];
  if (!r) throw new Error("Payout position query returned no row.");
  const difference = r.reserved - r.reservedByRows;
  return {
    // Per-teacher floors make this the sum of positive balances, computed below.
    liability: await sumPositiveBalances(now),
    paid: r.paid,
    inFlight: r.inFlight,
    failed: r.failed,
    commissionEarned: r.commission,
    ledgerPayouts: r.reserved,
    payoutRows: r.reservedByRows,
    difference,
    reconciled: difference === 0,
  };
}

async function sumPositiveBalances(now: Date): Promise<number> {
  const rows = await db.$queryRaw<Array<{ total: number }>>`
    SELECT COALESCE(SUM(GREATEST(0, b.earned - b.held - b.reserved)), 0)::float8 AS total FROM (
      SELECT "teacherId",
        SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT') AS earned,
        COALESCE(SUM("teacherAmount") FILTER (WHERE kind <> 'PAYOUT' AND "availableAt" > (${now}::timestamptz AT TIME ZONE 'UTC')), 0) AS held,
        COALESCE(-SUM("teacherAmount") FILTER (WHERE kind = 'PAYOUT'), 0) AS reserved
      FROM "TeacherLedgerEntry" GROUP BY "teacherId"
    ) b
  `;
  return rows[0]?.total ?? 0;
}

// ── CSV ──────────────────────────────────────────────────────────────────

/** A cell that a spreadsheet would run as a formula is prefixed so it stays text. Quoted per RFC 4180. */
export function csvCell(value: string | number | Date | null | undefined): string {
  let s = value instanceof Date ? value.toISOString() : value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export const PAYOUT_CSV_HEADER = [
  "Payout reference", "Teacher", "Teacher email", "Amount (INR)", "Status", "Method", "Destination", "UTR", "Created", "Paid at", "Receipt number", "Failure reason",
] as const;

export function payoutsToCsv(rows: PayoutReportRow[]): string {
  const lines = [PAYOUT_CSV_HEADER.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [r.payoutReference ?? r.id, r.teacherName, r.teacherEmail, r.amount, r.status, r.methodLabel, r.destinationMasked, r.utr, r.createdAt, r.paidAt, r.receiptNumber, r.failureReason]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}
