/**
 * Emails about payment details and payouts, sent through an outbox.
 *
 * `enqueueFinancialEmail` writes a row inside the same transaction as the event
 * that caused it, so the notice exists exactly when the event does. Delivery
 * happens after commit and is allowed to fail: a failed send leaves the row
 * FAILED with a retry time and never touches the payout. `drainFinancialEmails`
 * (called right after commit and again by a retry job) sends what is due.
 *
 * The recipient is read from User when sending, never stored on the row, and the
 * payload holds only what the message prints (no account numbers, no UTR beyond
 * what the teacher is told).
 */
import { db, type Tx } from "@repo/database";
import { log } from "@repo/logger";
import { sendPlainEmail } from "@repo/auth/plain-email";

export type FinancialEmailKind =
  | "PAYMENT_DETAILS_SUBMITTED"
  | "PAYMENT_DETAILS_APPROVED"
  | "PAYMENT_DETAILS_REJECTED"
  | "PAYOUT_INITIATED"
  | "PAYOUT_PAID"
  | "PAYOUT_FAILED"
  | "PAYOUT_CANCELLED";

/** Everything a template may print. Amounts are whole rupees. */
export interface FinancialEmailPayload {
  teacherName?: string;
  amount?: number;
  payoutReference?: string;
  receiptNumber?: string;
  utr?: string;
  /** ISO timestamp of the actual transfer. */
  paidAt?: string;
  methodLabel?: string;
  destinationMasked?: string;
  remainingBalance?: number;
  reason?: string;
}

export interface EnqueueInput {
  kind: FinancialEmailKind;
  userId: string;
  payoutId?: string | null;
  /** Same key twice means the same email once: retries and double submits cannot send two. */
  idempotencyKey: string;
  payload: FinancialEmailPayload;
}

/** Call inside the transaction that records the event. Returns the row id, or null if it already existed. */
export async function enqueueFinancialEmail(tx: Tx, input: EnqueueInput): Promise<string | null> {
  const existing = await tx.financialEmail.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } });
  if (existing) return null;
  const row = await tx.financialEmail.create({
    data: {
      kind: input.kind,
      userId: input.userId,
      payoutId: input.payoutId ?? null,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload as object,
    },
    select: { id: true },
  });
  return row.id;
}

// ── templates ────────────────────────────────────────────────────────────

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const esc = (v: string) =>
  v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

export function formatIst(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(iso)) + " IST";
}

interface Rendered {
  subject: string;
  lines: string[];
  rows: Array<[string, string]>;
  /** The receipt PDF is attached when this is true and the file is available. */
  attachReceipt?: boolean;
}

export function renderFinancialEmail(kind: FinancialEmailKind, p: FinancialEmailPayload): Rendered {
  const name = p.teacherName?.trim() || "there";
  const rows = (...r: Array<[string, string | undefined | null]>): Array<[string, string]> =>
    r.filter((x): x is [string, string] => Boolean(x[1]));

  switch (kind) {
    case "PAYMENT_DETAILS_SUBMITTED":
      return {
        subject: "We received your payment details",
        lines: [
          `Hi ${name},`,
          "We have received your bank or UPI details. Our team will verify them before any payout is made, and we will email you the result.",
          "You do not need to do anything else. If you did not submit these details, contact us immediately.",
        ],
        rows: [],
      };
    case "PAYMENT_DETAILS_APPROVED":
      return {
        subject: "Your payment details have been verified",
        lines: [`Hi ${name},`, "Your payment details are verified. Payouts can now be sent to the account you provided."],
        rows: rows(["Payout destination", p.destinationMasked]),
      };
    case "PAYMENT_DETAILS_REJECTED":
      return {
        subject: "Action needed: your payment details were not approved",
        lines: [
          `Hi ${name},`,
          "We could not verify your payment details, so payouts are on hold until they are corrected.",
          p.reason ? `Reason: ${p.reason}` : "Please review and resubmit them.",
          "Sign in to your teacher dashboard, open Earnings, then Payment details, to update them.",
        ],
        rows: [],
      };
    case "PAYOUT_INITIATED":
      return {
        subject: "A payout has been started for you",
        lines: [
          `Hi ${name},`,
          "A payout has been started for your earnings. You will get a second email with your receipt once the transfer is confirmed.",
        ],
        rows: rows(
          ["Amount", p.amount !== undefined ? inr(p.amount) : undefined],
          ["Payout reference", p.payoutReference],
          ["Payment method", p.methodLabel],
          ["Destination", p.destinationMasked]
        ),
      };
    case "PAYOUT_PAID":
      return {
        subject: "Your Language Metrics Teacher Payment Has Been Processed",
        lines: [
          `Hi ${name},`,
          "Your payment has been sent. Your payout receipt is attached, and you can download it again from Earnings in your teacher dashboard.",
          "This is a payment acknowledgement, not a tax invoice.",
        ],
        rows: rows(
          ["Amount paid", p.amount !== undefined ? inr(p.amount) : undefined],
          ["Payment date", p.paidAt ? formatIst(p.paidAt) : undefined],
          ["Payment method", p.methodLabel],
          ["Paid to", p.destinationMasked],
          ["Transaction reference (UTR)", p.utr],
          ["Receipt number", p.receiptNumber],
          ["Payout reference", p.payoutReference],
          ["Remaining available balance", p.remainingBalance !== undefined ? inr(p.remainingBalance) : undefined]
        ),
        attachReceipt: true,
      };
    case "PAYOUT_FAILED":
      return {
        subject: "A payout to you could not be completed",
        lines: [
          `Hi ${name},`,
          "A payout to you could not be completed. The amount is back in your available balance and has not been lost; we will retry it.",
          p.reason ? `Reason: ${p.reason}` : "",
        ].filter(Boolean),
        rows: rows(["Amount", p.amount !== undefined ? inr(p.amount) : undefined], ["Payout reference", p.payoutReference]),
      };
    case "PAYOUT_CANCELLED":
      return {
        subject: "A payout to you was cancelled",
        lines: [`Hi ${name},`, "A payout that was started for you was cancelled. The amount is back in your available balance."],
        rows: rows(["Amount", p.amount !== undefined ? inr(p.amount) : undefined], ["Payout reference", p.payoutReference]),
      };
  }
}

export function renderFinancialEmailBodies(r: Rendered): { text: string; html: string } {
  const text = [...r.lines, "", ...r.rows.map(([k, v]) => `${k}: ${v}`), "", "Language Metrics"].join("\n");
  const rowsHtml = r.rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #eef0f4;color:#6b7280;">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #eef0f4;text-align:right;color:#111827;">${esc(v)}</td></tr>`
    )
    .join("");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-top:4px solid #0f2a5c;border-radius:8px;padding:28px;">
<p style="margin:0 0 12px 0;font-size:12px;font-weight:600;color:#a07a24;letter-spacing:0.06em;text-transform:uppercase;">Language Metrics</p>
<h1 style="margin:0 0 16px 0;font-size:20px;line-height:1.3;color:#0f2a5c;">${esc(r.subject)}</h1>
${r.lines.map((l) => `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">${esc(l)}</p>`).join("")}
${r.rows.length ? `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">${rowsHtml}</table>` : ""}
</div></body></html>`;
  return { text, html };
}

// ── delivery ─────────────────────────────────────────────────────────────

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}
export type SendEmail = (input: SendEmailInput) => Promise<{ ok: true } | { ok: false; error: string }>;

export interface DrainDeps {
  send?: SendEmail;
  /** Returns the receipt PDF for a payout, or null when it cannot be produced right now. */
  loadReceipt?: (payoutId: string) => Promise<{ filename: string; content: Buffer } | null>;
  now?: Date;
  limit?: number;
  /** Restrict to these rows (used right after commit); omit to drain everything that is due. */
  ids?: string[];
  client?: typeof db;
}

export const MAX_EMAIL_ATTEMPTS = 8;
/** Minutes to wait after the Nth failed attempt: 1, 5, 30, 120, 360, 720, 1440, 1440. */
const BACKOFF_MINUTES = [1, 5, 30, 120, 360, 720, 1440, 1440];
export const nextAttemptDelayMs = (attempts: number) => (BACKOFF_MINUTES[Math.min(Math.max(attempts, 1), BACKOFF_MINUTES.length) - 1] ?? 1440) * 60_000;

const defaultSend: SendEmail = (i) =>
  sendPlainEmail({ to: i.to, subject: i.subject, text: i.text, html: i.html, attachments: i.attachments });

export interface DrainResult {
  attempted: number;
  sent: number;
  failed: number;
  skipped: number;
}

/**
 * Send what is due. Each row is claimed with a conditional update first, so two
 * workers (or a retry racing the post-commit send) never send the same email
 * twice. A row that errors is rescheduled with backoff; after MAX_EMAIL_ATTEMPTS
 * it stays FAILED for a person to look at.
 */
export async function drainFinancialEmails(deps: DrainDeps = {}): Promise<DrainResult> {
  const client = deps.client ?? db;
  const send = deps.send ?? defaultSend;
  const now = deps.now ?? new Date();
  const result: DrainResult = { attempted: 0, sent: 0, failed: 0, skipped: 0 };

  const due = await client.financialEmail.findMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      attempts: { lt: MAX_EMAIL_ATTEMPTS },
      nextAttemptAt: { lte: now },
      ...(deps.ids ? { id: { in: deps.ids } } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: deps.limit ?? 25,
  });

  for (const row of due) {
    // Claim: only one caller can move this row from the attempts it was read at.
    const claimed = await client.financialEmail.updateMany({
      where: { id: row.id, attempts: row.attempts, status: { in: ["PENDING", "FAILED"] } },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + nextAttemptDelayMs(row.attempts + 1)) },
    });
    if (claimed.count === 0) {
      result.skipped++;
      continue;
    }
    result.attempted++;

    const fail = async (error: string) => {
      result.failed++;
      await client.financialEmail.update({ where: { id: row.id }, data: { status: "FAILED", lastError: error.slice(0, 500) } });
      log.warn("Financial email not sent", { kind: row.kind, emailId: row.id, attempt: row.attempts + 1 });
    };

    try {
      const user = await client.user.findUnique({ where: { id: row.userId }, select: { email: true, deletedAt: true } });
      if (!user?.email || user.deletedAt) {
        await fail("Recipient has no usable email address.");
        continue;
      }
      const rendered = renderFinancialEmail(row.kind as FinancialEmailKind, row.payload as FinancialEmailPayload);
      const { text, html } = renderFinancialEmailBodies(rendered);

      let attachments: SendEmailInput["attachments"];
      if (rendered.attachReceipt && row.payoutId && deps.loadReceipt) {
        const receipt = await deps.loadReceipt(row.payoutId).catch(() => null);
        if (receipt) attachments = [{ filename: receipt.filename, content: receipt.content, contentType: "application/pdf" }];
      }

      const sent = await send({ to: user.email, subject: rendered.subject, text, html, attachments });
      if (sent.ok) {
        result.sent++;
        await client.financialEmail.update({ where: { id: row.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });
      } else {
        await fail(sent.error);
      }
    } catch (err) {
      await fail(err instanceof Error ? err.message : String(err));
    }
  }
  return result;
}
