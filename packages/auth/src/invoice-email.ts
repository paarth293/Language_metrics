/**
 * @repo/auth/invoice-email — Transactional invoice email helper using Resend.
 *
 * Shared across student-web, teacher-web, and admin-panel (via @repo/live-classes
 * or directly). Uses INVOICE_EMAIL_FROM and attaches the generated PDF buffer.
 * Never logs full recipient email addresses or secrets.
 */

import { Resend, type CreateEmailRequestOptions } from "resend";
import { log } from "@repo/logger";

const RESEND_TIMEOUT_MS = 10_000;

export interface InvoiceEmailResendClient {
  emails: Pick<Resend["emails"], "send">;
}

export interface SendInvoiceEmailInput {
  to: string;
  recipientName: string;
  invoiceNumber: string;
  orderId: string;
  issuedDateText: string;
  totalFormatted: string;
  description: string;
  sellerName: string;
  pdfBuffer: Buffer;
  pdfFilename: string;
  from?: string;
  replyTo?: string;
}

export type SendInvoiceEmailResult =
  | { ok: true; messageId?: string }
  | { ok: false; error: string };

let _resend: Resend | null = null;

function getResendClient(): Resend {
  if (!_resend) {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("RESEND_API_KEY is not set");
    }
    _resend = new Resend(apiKey);
  }
  return _resend;
}

const resendTimeout = () =>
  ({ signal: AbortSignal.timeout(RESEND_TIMEOUT_MS) }) as CreateEmailRequestOptions;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderInvoiceEmailHtml(input: SendInvoiceEmailInput): string {
  const name = escapeHtml(input.recipientName || "Customer");
  const seller = escapeHtml(input.sellerName);
  const invNum = escapeHtml(input.invoiceNumber);
  const orderId = escapeHtml(input.orderId);
  const dateText = escapeHtml(input.issuedDateText);
  const amountText = escapeHtml(input.totalFormatted);
  const desc = escapeHtml(input.description);

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:28px;">
      <p style="margin:0 0 8px 0;font-size:12px;font-weight:600;color:#4f46e5;letter-spacing:0.04em;text-transform:uppercase;">${seller}</p>
      <h1 style="margin:0 0 16px 0;font-size:20px;line-height:1.3;color:#111827;">Payment Invoice ${invNum}</h1>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#374151;">
        Hi ${name}, thank you for your payment. Please find your PDF invoice attached to this email.
      </p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
        <tr>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;color:#6b7280;">Invoice Number</td>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;text-align:right;font-weight:600;color:#111827;">${invNum}</td>
        </tr>
        <tr>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;color:#6b7280;">Issue Date</td>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;text-align:right;color:#111827;">${dateText}</td>
        </tr>
        <tr>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;color:#6b7280;">Order Reference</td>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;text-align:right;color:#111827;">${orderId}</td>
        </tr>
        <tr>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;color:#6b7280;">Item</td>
          <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;text-align:right;color:#111827;">${desc}</td>
        </tr>
        <tr>
          <td style="padding:10px 0 0 0;color:#111827;font-weight:600;">Total Paid</td>
          <td style="padding:10px 0 0 0;text-align:right;font-size:15px;font-weight:700;color:#111827;">${amountText}</td>
        </tr>
      </table>
      <p style="margin:18px 0 0 0;font-size:12px;line-height:1.5;color:#6b7280;">
        You can also download this invoice anytime from your account billing history.
      </p>
    </div>
  </body>
</html>`;
}

function renderInvoiceEmailText(input: SendInvoiceEmailInput): string {
  return [
    `${input.sellerName} — Payment Invoice ${input.invoiceNumber}`,
    "",
    `Hi ${input.recipientName || "Customer"},`,
    "",
    "Thank you for your payment. Your PDF invoice is attached to this email.",
    "",
    `Invoice Number: ${input.invoiceNumber}`,
    `Issue Date: ${input.issuedDateText}`,
    `Order Reference: ${input.orderId}`,
    `Item: ${input.description}`,
    `Total Paid: ${input.totalFormatted}`,
    "",
    "You can also download this invoice anytime from your account billing history.",
  ].join("\n");
}

/** Sends the invoice PDF via Resend with bounded timeout and explicit `{ data, error }` checking. */
export async function sendInvoiceEmail(
  input: SendInvoiceEmailInput,
  deps?: { resend?: InvoiceEmailResendClient },
): Promise<SendInvoiceEmailResult> {
  const from = input.from?.trim() || process.env.INVOICE_EMAIL_FROM?.trim();
  if (!from) {
    return { ok: false, error: "INVOICE_EMAIL_FROM is not configured" };
  }
  if (!input.to?.trim()) {
    return { ok: false, error: "Recipient email is missing" };
  }
  if (input.pdfBuffer.length < 5 || input.pdfBuffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return { ok: false, error: "Invalid PDF attachment buffer" };
  }

  try {
    const client = deps?.resend ?? getResendClient();
    const result = await client.emails.send(
      {
        from,
        to: input.to.trim(),
        replyTo: input.replyTo,
        subject: `Your ${input.sellerName} Invoice ${input.invoiceNumber}`,
        html: renderInvoiceEmailHtml(input),
        text: renderInvoiceEmailText(input),
        attachments: [
          {
            filename: input.pdfFilename,
            content: input.pdfBuffer,
            contentType: "application/pdf",
          },
        ],
      },
      resendTimeout(),
    );

    if (result.error) {
      const msg = result.error.message || "Resend returned an error";
      log.error("Invoice email failed", {
        invoiceNumber: input.invoiceNumber,
        orderId: input.orderId,
        error: msg,
      });
      return { ok: false, error: msg };
    }

    log.info("Invoice email sent", {
      invoiceNumber: input.invoiceNumber,
      orderId: input.orderId,
      messageId: result.data?.id ?? null,
    });
    return { ok: true, messageId: result.data?.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error("Invoice email exception", {
      invoiceNumber: input.invoiceNumber,
      orderId: input.orderId,
      error: msg,
    });
    return { ok: false, error: msg };
  }
}
