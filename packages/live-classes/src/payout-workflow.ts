/**
 * Manual, admin-controlled teacher payouts (Phase 1).
 *
 * The platform never moves money here. An admin transfers it outside the app,
 * then records the bank/UPI reference (UTR); the system keeps the ledger honest.
 *
 *   initiate    PENDING     amount is RESERVED: a PAYOUT debit hits the ledger now,
 *                           so the same money can't be offered twice
 *   processing  PROCESSING  optional marker: the admin has started the transfer
 *   confirm     PAID        admin recorded a UTR; receipt is generated and emailed
 *   fail        FAILED      the transfer did not happen (or the bank returned it):
 *                           the reservation is released, once
 *   cancel      CANCELLED   admin withdrew a payout that never reached the bank:
 *                           the reservation is released, once
 *
 * Nothing becomes PAID by itself. A retry after FAILED/CANCELLED is a new payout
 * with its own reference. Every action locks the teacher's profile row first, so
 * payouts, approvals and detail edits for one teacher are serialised; the
 * idempotency key makes a double click or network retry return the same payout.
 *
 * Email and receipt generation happen AFTER the transaction commits and can
 * never undo it: a payout that was confirmed stays PAID if either fails, and the
 * outbox/receipt are retried later.
 */
import { db, Prisma, type Tx } from "@repo/database";
import { log } from "@repo/logger";
import { getEarningsBalances, returnFailedPayout } from "./teacher-earnings";
import { destinationLabel, methodLabel } from "./payment-details";
import { drainFinancialEmails, enqueueFinancialEmail, type FinancialEmailPayload } from "./financial-email";
import { ensurePayoutReceipt, loadPayoutReceipt } from "./payout-receipt";
import { getIndianFiscalYear } from "./invoice-config";

export type PayoutErrorCode =
  | "INVALID_AMOUNT"
  | "INVALID_REQUEST"
  | "TEACHER_NOT_FOUND"
  | "TEACHER_NOT_APPROVED"
  | "PAYMENT_DETAILS_NOT_VERIFIED"
  | "INSUFFICIENT_AVAILABLE"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYOUT_NOT_FOUND"
  | "INVALID_TRANSITION"
  | "INVALID_UTR"
  | "DUPLICATE_UTR"
  | "ALREADY_PAID_WITH_DIFFERENT_UTR"
  | "INVALID_REASON"
  | "INVALID_PAID_DATE";

export class PayoutError extends Error {
  constructor(message: string, readonly code: PayoutErrorCode) {
    super(message);
    this.name = "PayoutError";
  }
}

export type PayoutStatusName = "PENDING" | "PROCESSING" | "PAID" | "FAILED" | "CANCELLED";

/**
 * Which status changes are legal. FAILED and CANCELLED are final (a retry is a
 * new payout), nothing goes back to PENDING, and PAID can only become FAILED
 * (the bank returned the transfer). Same status is a harmless repeat.
 */
export function canTransitionPayout(from: string, to: string): boolean {
  if (from === to) return true;
  switch (from) {
    case "PENDING":
      return to === "PROCESSING" || to === "PAID" || to === "FAILED" || to === "CANCELLED";
    case "PROCESSING":
      return to === "PAID" || to === "FAILED" || to === "CANCELLED";
    case "PAID":
      return to === "FAILED";
    default:
      return false;
  }
}

// ── validation ───────────────────────────────────────────────────────────

const UTR_PATTERN = /^[A-Z0-9][A-Z0-9\-_/]{5,39}$/;

/** Bank/UPI references are letters and digits; normalise case and whitespace so "abc 123" and "ABC123" are one UTR. */
export function normalizeUtr(raw: unknown): string {
  const utr = typeof raw === "string" ? raw.replace(/\s+/g, "").toUpperCase() : "";
  if (!UTR_PATTERN.test(utr)) {
    throw new PayoutError("Enter the transaction reference (UTR): 6 to 40 letters or digits.", "INVALID_UTR");
  }
  return utr;
}

function requireReason(raw: unknown): string {
  const reason = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (reason.length < 5 || reason.length > 500) {
    throw new PayoutError("Give a reason of 5 to 500 characters.", "INVALID_REASON");
  }
  return reason;
}

const KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,100}$/;

// ── numbering ────────────────────────────────────────────────────────────

async function nextNumber(tx: Tx, key: string): Promise<number> {
  const seq = await tx.invoiceSequence.upsert({
    where: { fiscalYear: key },
    create: { fiscalYear: key, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
  });
  return seq.lastNumber;
}

export const formatPayoutReference = (year: number, n: number) => `LMP-${year}-${String(n).padStart(6, "0")}`;
export const formatReceiptNumber = (fiscalYear: string, n: number) => `LMR/${fiscalYear}/${String(n).padStart(6, "0")}`;

// ── shared ───────────────────────────────────────────────────────────────

async function lockTeacher(tx: Tx, teacherId: string): Promise<{ name: string; status: string }> {
  const rows = await tx.$queryRaw<{ name: string; status: string }[]>`
    SELECT "name", "status"::text AS "status" FROM "TeacherProfile" WHERE "userId" = ${teacherId}::uuid FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new PayoutError("Teacher not found.", "TEACHER_NOT_FOUND");
  return row;
}

export type PayoutRecord = NonNullable<Awaited<ReturnType<typeof db.payout.findUnique>>>;

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

async function recordEvent(
  tx: Tx,
  e: { payoutId: string; action: string; from?: PayoutStatusName | null; to?: PayoutStatusName | null; actorId: string; amount?: number; note?: string | null }
) {
  await tx.payoutEvent.create({
    data: { payoutId: e.payoutId, action: e.action, fromStatus: e.from ?? null, toStatus: e.to ?? null, actorId: e.actorId, amount: e.amount ?? null, note: e.note ?? null },
  });
}

async function notify(tx: Tx, p: { teacherId: string; title: string; message: string; email: { kind: Parameters<typeof enqueueFinancialEmail>[1]["kind"]; key: string; payoutId: string; payload: FinancialEmailPayload } }) {
  await tx.notification.create({ data: { userId: p.teacherId, type: "PAYMENT_UPDATE", title: p.title, message: p.message } });
  return enqueueFinancialEmail(tx, { kind: p.email.kind, userId: p.teacherId, payoutId: p.email.payoutId, idempotencyKey: p.email.key, payload: p.email.payload });
}

/** After commit: try to send. Whatever happens here, the payout stands and the row stays in the outbox. */
async function sendAfterCommit(emailIds: Array<string | null>, withReceipt = false, payoutId?: string) {
  try {
    if (withReceipt && payoutId) {
      await ensurePayoutReceipt(payoutId).catch((err) => log.error("Payout receipt generation failed; will retry on download", { payoutId, error: err instanceof Error ? err.message : String(err) }));
    }
    const ids = emailIds.filter((x): x is string => Boolean(x));
    if (ids.length) await drainFinancialEmails({ ids, loadReceipt: loadPayoutReceipt });
  } catch (err) {
    log.error("Post-commit payout email failed", { payoutId, error: err instanceof Error ? err.message : String(err) });
  }
}

// ── initiate ─────────────────────────────────────────────────────────────

export interface InitiatePayoutInput {
  teacherId: string;
  /** Whole rupees. Decided server-side as "at most the available balance"; the client's number is only a request. */
  amount: number;
  /** One per form submit. The same key always returns the same payout. */
  idempotencyKey: string;
  adminId: string;
  note?: string;
  now?: Date;
}

export interface InitiatePayoutResult {
  payout: PayoutRecord;
  /** True when this call found the payout a previous call (same key) had already made. */
  replayed: boolean;
  availableAfter: number;
}

export async function initiatePayout(input: InitiatePayoutInput): Promise<InitiatePayoutResult> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new PayoutError("Payout amount must be a positive whole number of rupees.", "INVALID_AMOUNT");
  }
  if (!KEY_PATTERN.test(input.idempotencyKey ?? "")) {
    throw new PayoutError("A valid idempotency key is required.", "INVALID_REQUEST");
  }
  const now = input.now ?? new Date();

  const result = await db.$transaction(async (tx) => {
    const teacher = await lockTeacher(tx, input.teacherId);

    // Checked under the lock, so a concurrent double submit sees the first one's row.
    const existing = await tx.payout.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      if (existing.teacherId !== input.teacherId || existing.amount !== input.amount) {
        throw new PayoutError("This request key was already used for a different payout.", "IDEMPOTENCY_CONFLICT");
      }
      const b = await getEarningsBalances(input.teacherId, now, tx);
      return { payout: existing, replayed: true, availableAfter: b.available, emailId: null as string | null };
    }

    if (teacher.status !== "APPROVED") {
      throw new PayoutError("This teacher is not approved, so a payout cannot be created.", "TEACHER_NOT_APPROVED");
    }
    const details = await tx.teacherPaymentDetails.findUnique({ where: { teacherId: input.teacherId } });
    if (!details || details.status !== "VERIFIED" || !details.preferredMethod) {
      throw new PayoutError("The teacher's payment details are not verified. Verify them before paying.", "PAYMENT_DETAILS_NOT_VERIFIED");
    }

    const balances = await getEarningsBalances(input.teacherId, now, tx);
    if (input.amount > balances.available) {
      throw new PayoutError(`Only ${inr(balances.available)} is available to pay out.`, "INSUFFICIENT_AVAILABLE");
    }

    const year = new Date(now.getTime() + 330 * 60_000).getUTCFullYear();
    const reference = formatPayoutReference(year, await nextNumber(tx, `PAYOUT-${year}`));
    const destination = destinationLabel(details);

    const payout = await tx.payout.create({
      data: {
        teacherId: input.teacherId,
        amount: input.amount,
        status: "PENDING",
        periodStart: now,
        periodEnd: now,
        currency: "INR",
        payoutReference: reference,
        paymentMethod: details.preferredMethod,
        destinationMasked: destination,
        detailsVersion: details.version,
        initiatedById: input.adminId,
        idempotencyKey: input.idempotencyKey,
      },
    });
    // The reservation: money leaves the available balance the moment the payout exists.
    await tx.teacherLedgerEntry.create({
      data: {
        teacherId: input.teacherId,
        kind: "PAYOUT",
        payoutId: payout.id,
        teacherAmount: -input.amount,
        idempotencyKey: `payout:${payout.id}`,
        source: "ADMIN",
        note: input.note ?? `Payout ${reference}`,
      },
    });
    await recordEvent(tx, { payoutId: payout.id, action: "INITIATED", to: "PENDING", actorId: input.adminId, amount: input.amount, note: input.note });
    const emailId = await notify(tx, {
      teacherId: input.teacherId,
      title: "Payout started",
      message: `A payout of ${inr(input.amount)} (${reference}) has been started to ${destination}.`,
      email: {
        kind: "PAYOUT_INITIATED",
        key: `payout-initiated:${payout.id}`,
        payoutId: payout.id,
        payload: { teacherName: teacher.name, amount: input.amount, payoutReference: reference, methodLabel: methodLabel(details.preferredMethod), destinationMasked: destination },
      },
    });
    return { payout, replayed: false, availableAfter: balances.available - input.amount, emailId };
  });

  if (!result.replayed) await sendAfterCommit([result.emailId]);
  return { payout: result.payout, replayed: result.replayed, availableAfter: result.availableAfter };
}

// ── load + lock a payout ─────────────────────────────────────────────────

async function withPayoutLock<T>(payoutId: string, fn: (tx: Tx, payout: PayoutRecord, teacher: { name: string }) => Promise<T>): Promise<T> {
  const probe = await db.payout.findUnique({ where: { id: payoutId }, select: { teacherId: true } });
  if (!probe) throw new PayoutError("Payout not found.", "PAYOUT_NOT_FOUND");
  return db.$transaction(async (tx) => {
    const teacher = await lockTeacher(tx, probe.teacherId);
    // Re-read under the lock: it may have changed while we waited.
    const payout = await tx.payout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new PayoutError("Payout not found.", "PAYOUT_NOT_FOUND");
    return fn(tx, payout, teacher);
  });
}

// ── processing ───────────────────────────────────────────────────────────

export async function markPayoutProcessing(input: { payoutId: string; adminId: string }): Promise<PayoutRecord> {
  return withPayoutLock(input.payoutId, async (tx, payout) => {
    if (payout.status === "PROCESSING") return payout;
    if (!canTransitionPayout(payout.status, "PROCESSING")) {
      throw new PayoutError(`A ${payout.status.toLowerCase()} payout cannot be moved to processing.`, "INVALID_TRANSITION");
    }
    const updated = await tx.payout.update({ where: { id: payout.id }, data: { status: "PROCESSING" } });
    await recordEvent(tx, { payoutId: payout.id, action: "PROCESSING", from: payout.status, to: "PROCESSING", actorId: input.adminId });
    return updated;
  });
}

// ── confirm paid ─────────────────────────────────────────────────────────

export interface ConfirmPayoutInput {
  payoutId: string;
  adminId: string;
  utr: string;
  /** When the transfer actually happened. Defaults to now; never in the future. */
  paidAt?: Date;
  now?: Date;
}

export async function confirmPayoutPaid(input: ConfirmPayoutInput): Promise<{ payout: PayoutRecord; replayed: boolean }> {
  const utr = normalizeUtr(input.utr);
  const now = input.now ?? new Date();
  const paidAt = input.paidAt ?? now;
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > now.getTime() + 5 * 60_000) {
    throw new PayoutError("The payment date cannot be in the future.", "INVALID_PAID_DATE");
  }

  let outcome: { payout: PayoutRecord; replayed: boolean; emailId: string | null };
  try {
    outcome = await withPayoutLock(input.payoutId, async (tx, payout, teacher) => {
      if (payout.status === "PAID") {
        if (payout.transactionRef === utr) return { payout, replayed: true, emailId: null };
        throw new PayoutError("This payout is already paid with a different reference.", "ALREADY_PAID_WITH_DIFFERENT_UTR");
      }
      if (!canTransitionPayout(payout.status, "PAID")) {
        throw new PayoutError(`A ${payout.status.toLowerCase()} payout cannot be marked paid. Start a new payout instead.`, "INVALID_TRANSITION");
      }
      const clash = await tx.payout.findFirst({
        where: { transactionRef: utr, status: "PAID", payoutReference: { not: null }, id: { not: payout.id } },
        select: { payoutReference: true },
      });
      if (clash) {
        throw new PayoutError(`This UTR is already recorded against payout ${clash.payoutReference}.`, "DUPLICATE_UTR");
      }

      const receiptNumber = formatReceiptNumber(getIndianFiscalYear(paidAt), await nextNumber(tx, `PAYOUT-RECEIPT-${getIndianFiscalYear(paidAt)}`));
      const updated = await tx.payout.update({
        where: { id: payout.id },
        data: { status: "PAID", transactionRef: utr, paidAt, confirmedById: input.adminId, receiptNumber, failureReason: null },
      });
      await recordEvent(tx, { payoutId: payout.id, action: "CONFIRMED_PAID", from: payout.status, to: "PAID", actorId: input.adminId, amount: payout.amount, note: `UTR ${utr}` });

      const balances = await getEarningsBalances(payout.teacherId, now, tx);
      const emailId = await notify(tx, {
        teacherId: payout.teacherId,
        title: "Payment processed",
        message: `${inr(payout.amount)} has been paid to ${payout.destinationMasked ?? "your account"}. Your receipt is ready in Earnings.`,
        email: {
          kind: "PAYOUT_PAID",
          key: `payout-paid:${payout.id}`,
          payoutId: payout.id,
          payload: {
            teacherName: teacher.name,
            amount: payout.amount,
            payoutReference: payout.payoutReference ?? undefined,
            receiptNumber,
            utr,
            paidAt: paidAt.toISOString(),
            methodLabel: methodLabel(payout.paymentMethod ?? "BANK_TRANSFER"),
            destinationMasked: payout.destinationMasked ?? undefined,
            remainingBalance: balances.available,
          },
        },
      });
      return { payout: updated, replayed: false, emailId };
    });
  } catch (err) {
    // The partial unique index is the last line of defence when two admins race with the same UTR.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new PayoutError("This UTR is already recorded against another payout.", "DUPLICATE_UTR");
    }
    throw err;
  }

  if (!outcome.replayed) await sendAfterCommit([outcome.emailId], true, outcome.payout.id);
  return { payout: outcome.payout, replayed: outcome.replayed };
}

// ── fail / cancel (both release the reservation, once) ───────────────────

async function releasePayout(
  input: { payoutId: string; adminId: string; reason: string; to: "FAILED" | "CANCELLED"; now?: Date }
): Promise<{ payout: PayoutRecord; replayed: boolean }> {
  const reason = requireReason(input.reason);
  const now = input.now ?? new Date();
  const outcome = await withPayoutLock(input.payoutId, async (tx, payout, teacher) => {
    if (payout.status === input.to) return { payout, replayed: true, emailId: null as string | null };
    if (!canTransitionPayout(payout.status, input.to)) {
      throw new PayoutError(`A ${payout.status.toLowerCase()} payout cannot be ${input.to.toLowerCase()}.`, "INVALID_TRANSITION");
    }
    const updated = await tx.payout.update({ where: { id: payout.id }, data: { status: input.to, failureReason: reason } });
    // Idempotent on its own key: releasing twice can never credit twice.
    await returnFailedPayout(tx, { id: payout.id, teacherId: payout.teacherId, amount: payout.amount });
    await recordEvent(tx, { payoutId: payout.id, action: input.to, from: payout.status, to: input.to, actorId: input.adminId, amount: payout.amount, note: reason });

    const balances = await getEarningsBalances(payout.teacherId, now, tx);
    const emailId = await notify(tx, {
      teacherId: payout.teacherId,
      title: input.to === "FAILED" ? "Payout could not be completed" : "Payout cancelled",
      message: `Payout ${payout.payoutReference ?? ""} of ${inr(payout.amount)} was ${input.to === "FAILED" ? "not completed" : "cancelled"}. The amount is back in your available balance.`.replace("  ", " "),
      email: {
        kind: input.to === "FAILED" ? "PAYOUT_FAILED" : "PAYOUT_CANCELLED",
        key: `payout-${input.to.toLowerCase()}:${payout.id}`,
        payoutId: payout.id,
        payload: { teacherName: teacher.name, amount: payout.amount, payoutReference: payout.payoutReference ?? undefined, reason, remainingBalance: balances.available },
      },
    });
    return { payout: updated, replayed: false, emailId };
  });
  if (!outcome.replayed) await sendAfterCommit([outcome.emailId], false, outcome.payout.id);
  return { payout: outcome.payout, replayed: outcome.replayed };
}

/** The transfer did not happen (or the bank sent it back). Money returns to the teacher's balance, once. */
export const failPayout = (input: { payoutId: string; adminId: string; reason: string; now?: Date }) => releasePayout({ ...input, to: "FAILED" });

/** Withdraw a payout that never reached the bank. Only before it is paid. */
export const cancelPayout = (input: { payoutId: string; adminId: string; reason: string; now?: Date }) => releasePayout({ ...input, to: "CANCELLED" });

// ── totals for dashboards ────────────────────────────────────────────────

export interface TeacherPayoutTotals {
  /** Confirmed PAID. */
  received: number;
  /** PENDING + PROCESSING: reserved, not yet confirmed. */
  inFlight: number;
}

/** From the Payout table, so what a dashboard calls "received" is what an admin confirmed, not just ledger debits. */
export async function getTeacherPayoutTotals(teacherId: string, client: Pick<Tx, "payout"> = db): Promise<TeacherPayoutTotals> {
  const groups = await client.payout.groupBy({
    by: ["status"],
    where: { teacherId, status: { in: ["PAID", "PENDING", "PROCESSING"] } },
    _sum: { amount: true },
  });
  const sum = (s: string) => groups.find((g) => g.status === s)?._sum.amount ?? 0;
  return { received: sum("PAID"), inFlight: sum("PENDING") + sum("PROCESSING") };
}
