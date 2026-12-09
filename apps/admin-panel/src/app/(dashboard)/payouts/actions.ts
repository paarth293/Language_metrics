"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import {
  approvePaymentDetails,
  cancelPayout,
  confirmPayoutPaid,
  drainFinancialEmails,
  failPayout,
  initiatePayout,
  loadPayoutReceipt,
  markPayoutProcessing,
  PaymentDetailsError,
  PayoutError,
  rejectPaymentDetails,
  revealPaymentDestination,
} from "@repo/live-classes";
import { db } from "@repo/database";
import { requirePermission } from "@/lib/guards";
import { auditLog } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { AdminInputError, MAX_PAYOUT_AMOUNT, parseId } from "@/lib/admin-action-input";

/**
 * Every payout action: permission first, then a rate limit, then validation,
 * then the workflow (which owns the rules), then an audit record. The workflow
 * decides amounts and legality; nothing the browser sends is trusted beyond
 * "which payout / which teacher" and what the admin typed (UTR, reason).
 *
 * Errors come back as values, not exceptions, so the UI can show the message
 * (Next.js hides thrown messages from the client in production).
 */
export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function context(adminId: string) {
  const h = await headers();
  return {
    adminId,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    userAgent: h.get("user-agent") ?? null,
  };
}

async function guarded<T extends object>(
  bucket: string,
  limit: { limit: number; windowMs: number },
  run: (admin: Awaited<ReturnType<typeof requirePermission>>) => Promise<ActionResult<T>>
): Promise<ActionResult<T>> {
  let admin: Awaited<ReturnType<typeof requirePermission>>;
  try {
    admin = await requirePermission("payouts:manage");
  } catch {
    return { ok: false, error: "You do not have permission to manage payouts." };
  }
  const rl = await rateLimit(`${bucket}:${admin.id}`, limit);
  if (!rl.ok) return { ok: false, error: `Too many attempts. Try again in ${Math.ceil(rl.retryAfterMs / 1000)} seconds.` };
  try {
    return await run(admin);
  } catch (err) {
    if (err instanceof PayoutError || err instanceof PaymentDetailsError || err instanceof AdminInputError) {
      return { ok: false, error: err.message };
    }
    console.error(`payout action ${bucket} failed`, err);
    return { ok: false, error: "Something went wrong. Nothing was changed; refresh and try again." };
  }
}

const WRITE = { limit: 30, windowMs: 60_000 };

function refresh(teacherId?: string) {
  revalidatePath("/payouts");
  revalidatePath("/teachers");
  if (teacherId) revalidatePath(`/teachers/${teacherId}`);
}

export async function initiatePayoutAction(input: { teacherId: string; amount: number; idempotencyKey: string; note?: string }) {
  return guarded("payout-initiate", WRITE, async (admin) => {
    const teacherId = parseId(input?.teacherId, "teacher");
    if (typeof input.amount !== "number" || !Number.isInteger(input.amount) || input.amount <= 0 || input.amount > MAX_PAYOUT_AMOUNT) {
      throw new AdminInputError("Enter a whole-rupee amount greater than zero.");
    }
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) : undefined;
    const res = await initiatePayout({ teacherId, amount: input.amount, idempotencyKey: String(input.idempotencyKey ?? ""), adminId: admin.id, note: note || undefined });
    if (!res.replayed) {
      await auditLog(await context(admin.id), "PAYOUT_INITIATED", res.payout.id, { payoutId: res.payout.id, teacherId, amount: input.amount, reference: res.payout.payoutReference });
    }
    refresh(teacherId);
    return { ok: true as const, payoutId: res.payout.id, reference: res.payout.payoutReference, replayed: res.replayed, availableAfter: res.availableAfter };
  });
}

export async function markProcessingAction(payoutId: string) {
  return guarded("payout-processing", WRITE, async (admin) => {
    const id = parseId(payoutId, "payout");
    const payout = await markPayoutProcessing({ payoutId: id, adminId: admin.id });
    await auditLog(await context(admin.id), "PAYOUT_PROCESSING", id, { payoutId: id });
    refresh(payout.teacherId);
    return { ok: true as const };
  });
}

export async function confirmPaidAction(input: { payoutId: string; utr: string; paidAt?: string }) {
  return guarded("payout-confirm", WRITE, async (admin) => {
    const id = parseId(input?.payoutId, "payout");
    let paidAt: Date | undefined;
    if (input.paidAt) {
      paidAt = new Date(input.paidAt);
      if (Number.isNaN(paidAt.getTime())) throw new AdminInputError("The payment date is not valid.");
    }
    const res = await confirmPayoutPaid({ payoutId: id, adminId: admin.id, utr: String(input.utr ?? ""), paidAt });
    if (!res.replayed) {
      await auditLog(await context(admin.id), "PAYOUT_CONFIRMED_PAID", id, { payoutId: id, amount: res.payout.amount, utr: res.payout.transactionRef, receipt: res.payout.receiptNumber });
    }
    refresh(res.payout.teacherId);
    return { ok: true as const, receiptNumber: res.payout.receiptNumber };
  });
}

export async function failPayoutAction(input: { payoutId: string; reason: string }) {
  return guarded("payout-fail", WRITE, async (admin) => {
    const id = parseId(input?.payoutId, "payout");
    const res = await failPayout({ payoutId: id, adminId: admin.id, reason: String(input.reason ?? "") });
    if (!res.replayed) await auditLog(await context(admin.id), "PAYOUT_FAILED", id, { payoutId: id, reason: input.reason });
    refresh(res.payout.teacherId);
    return { ok: true as const };
  });
}

export async function cancelPayoutAction(input: { payoutId: string; reason: string }) {
  return guarded("payout-cancel", WRITE, async (admin) => {
    const id = parseId(input?.payoutId, "payout");
    const res = await cancelPayout({ payoutId: id, adminId: admin.id, reason: String(input.reason ?? "") });
    if (!res.replayed) await auditLog(await context(admin.id), "PAYOUT_CANCELLED", id, { payoutId: id, reason: input.reason });
    refresh(res.payout.teacherId);
    return { ok: true as const };
  });
}

// ── payment details ──────────────────────────────────────────────────────

export async function approveDetailsAction(input: { teacherId: string; expectedVersion: number }) {
  return guarded("details-approve", WRITE, async (admin) => {
    const teacherId = parseId(input?.teacherId, "teacher");
    if (!Number.isInteger(input.expectedVersion)) throw new AdminInputError("Reload the page and try again.");
    await approvePaymentDetails({ teacherId, adminId: admin.id, expectedVersion: input.expectedVersion });
    await auditLog(await context(admin.id), "PAYMENT_DETAILS_APPROVED", teacherId, { teacherId, version: input.expectedVersion });
    refresh(teacherId);
    return { ok: true as const };
  });
}

export async function rejectDetailsAction(input: { teacherId: string; expectedVersion: number; reason: string }) {
  return guarded("details-reject", WRITE, async (admin) => {
    const teacherId = parseId(input?.teacherId, "teacher");
    if (!Number.isInteger(input.expectedVersion)) throw new AdminInputError("Reload the page and try again.");
    await rejectPaymentDetails({ teacherId, adminId: admin.id, expectedVersion: input.expectedVersion, reason: String(input.reason ?? "") });
    await auditLog(await context(admin.id), "PAYMENT_DETAILS_REJECTED", teacherId, { teacherId, version: input.expectedVersion, reason: input.reason });
    refresh(teacherId);
    return { ok: true as const };
  });
}

export interface RevealedDestination {
  method: "BANK_TRANSFER" | "UPI";
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  accountNumber: string | null;
  upiId: string | null;
}

/** The only path that returns full account details. Tightly rate limited, written to the details event trail and the admin audit log. */
export async function revealDetailsAction(teacherId: string): Promise<ActionResult<{ details: RevealedDestination }>> {
  return guarded("details-reveal", { limit: 10, windowMs: 10 * 60_000 }, async (admin) => {
    const id = parseId(teacherId, "teacher");
    const secrets = await revealPaymentDestination({ teacherId: id, adminId: admin.id });
    await auditLog(await context(admin.id), "PAYMENT_DETAILS_REVEALED", id, { teacherId: id });
    return {
      ok: true as const,
      details: {
        method: secrets.preferredMethod,
        accountHolderName: secrets.accountHolderName,
        bankName: secrets.bankName,
        ifsc: secrets.ifsc,
        accountNumber: secrets.accountNumber,
        upiId: secrets.upiId,
      },
    };
  });
}

// ── emails ───────────────────────────────────────────────────────────────

/** Retry every payout/payment-details email that is waiting or failed. Safe to press repeatedly: each row is claimed before sending. */
export async function retryFinancialEmailsAction(): Promise<ActionResult<{ sent: number; failed: number; remaining: number }>> {
  return guarded("email-retry", { limit: 6, windowMs: 60_000 }, async (admin) => {
    const result = await drainFinancialEmails({ limit: 100, now: new Date(Date.now() + 24 * 3_600_000), loadReceipt: loadPayoutReceipt });
    const remaining = await db.financialEmail.count({ where: { status: { in: ["PENDING", "FAILED"] }, attempts: { lt: 8 } } });
    await auditLog(await context(admin.id), "FINANCIAL_EMAILS_RETRIED", "financial-emails", { sent: result.sent, failed: result.failed });
    revalidatePath("/payouts");
    return { ok: true as const, sent: result.sent, failed: result.failed, remaining };
  });
}
