/**
 * @repo/auth/invoice-email — Transactional invoice email helper.
 *
 * Supports Zoho Mail SMTP (via nodemailer using ZOHO_SMTP_HOST, ZOHO_SMTP_PORT,
 * ZOHO_EMAIL, ZOHO_APP_PASSWORD with verified sender alias in INVOICE_EMAIL_FROM)
 * and Resend (via RESEND_API_KEY). Never logs full recipient email addresses
 * or credentials.
 */

import nodemailer, { type Transporter } from "nodemailer";
import { Resend, type CreateEmailRequestOptions } from "resend";
import { log } from "@repo/logger";

const RESEND_TIMEOUT_MS = 10_000;
const SMTP_TIMEOUTS = {
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
};

export interface InvoiceEmailResendClient {
  emails: Pick<Resend["emails"], "send">;
}

export interface InvoiceSmtpClient {
  sendMail: (mail: {
    from: string;
    to: string;
    replyTo?: string;
    subject: string;
    html: string;
    text: string;
    attachments: Array<{ filename: string; content: Buffer; contentType: string }>;
  }) => Promise<{ messageId?: string }>;
}

export interface SendInvoiceEmailInput {
  to: string;
  recipientName: string;
  invoiceNumber: string;
  orderId: string;
  /** Gateway payment reference (e.g. Cashfree payment id); shown when present. */
  paymentReference?: string | null;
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
  | { ok: true; messageId?: string; provider: "zoho" | "resend" }
  | { ok: false; error: string };

let _resend: Resend | null = null;
let _smtp: Transporter | null = null;

function getSmtpTransporter(): Transporter | null {
  if (_smtp) return _smtp;
  const host = process.env.ZOHO_SMTP_HOST?.trim();
  const portRaw = process.env.ZOHO_SMTP_PORT?.trim() || "465";
  const user = process.env.ZOHO_EMAIL?.trim();
  const pass = process.env.ZOHO_APP_PASSWORD?.trim();
  if (!host || !user || !pass) return null;

  const port = Number.parseInt(portRaw, 10) || 465;
  _smtp = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    ...SMTP_TIMEOUTS,
  });
  return _smtp;
}

function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;
  if (!_resend) {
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
  const paymentRef = input.paymentReference ? escapeHtml(input.paymentReference) : null;
  const row = (label: string, value: string) => `
        <tr>
          <td style="padding:8px 0;border-bottom:1px solid #eef0f4;color:#6b7280;">${label}</td>
          <td style="padding:8px 0;border-bottom:1px solid #eef0f4;text-align:right;color:#111827;">${value}</td>
        </tr>`;

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-top:4px solid #0f2a5c;border-radius:8px;padding:28px;">
      <p style="margin:0 0 8px 0;font-size:12px;font-weight:600;color:#a07a24;letter-spacing:0.06em;text-transform:uppercase;">${seller}</p>
      <h1 style="margin:0 0 6px 0;font-size:20px;line-height:1.3;color:#0f2a5c;">Payment received &mdash; Invoice ${invNum}</h1>
      <p style="margin:0 0 16px 0;font-size:13px;color:#047857;font-weight:600;">&#10003; Paid in full</p>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#374151;">
        Hi ${name}, thank you for your payment. Your tax invoice is attached to this email as a PDF.
      </p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">${row("Invoice Number", `<strong>${invNum}</strong>`)}${row("Invoice Date", dateText)}${row("Order Reference", orderId)}${paymentRef ? row("Payment Reference", paymentRef) : ""}${row("Item", desc)}
        <tr>
          <td style="padding:12px 0 0 0;color:#111827;font-weight:600;">Total Paid</td>
          <td style="padding:12px 0 0 0;text-align:right;font-size:16px;font-weight:700;color:#0f2a5c;">${amountText}</td>
        </tr>
      </table>
      <p style="margin:18px 0 0 0;font-size:12px;line-height:1.5;color:#6b7280;">
        You can also download this invoice anytime from your account billing history. Reply to this email if anything looks incorrect.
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
    "Thank you for your payment. Your tax invoice is attached to this email as a PDF.",
    "",
    `Invoice Number: ${input.invoiceNumber}`,
    `Issue Date: ${input.issuedDateText}`,
    `Order Reference: ${input.orderId}`,
    ...(input.paymentReference ? [`Payment Reference: ${input.paymentReference}`] : []),
    `Item: ${input.description}`,
    `Total Paid: ${input.totalFormatted}`,
    "",
    "You can also download this invoice anytime from your account billing history.",
  ].join("\n");
}

/**
 * Sends the invoice PDF using Zoho Mail SMTP (when configured) or Resend.
 * Returns `{ ok: true, provider, messageId }` or `{ ok: false, error }`.
 */
export async function sendInvoiceEmail(
  input: SendInvoiceEmailInput,
  deps?: { resend?: InvoiceEmailResendClient; smtp?: InvoiceSmtpClient },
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

  const subject = `Your ${input.sellerName} Invoice ${input.invoiceNumber}`;
  const html = renderInvoiceEmailHtml(input);
  const text = renderInvoiceEmailText(input);
  const attachments = [
    {
      filename: input.pdfFilename,
      content: input.pdfBuffer,
      contentType: "application/pdf",
    },
  ];

  let zohoError: string | null = null;
  let lastError = "No email provider configured (set ZOHO_SMTP_HOST/ZOHO_EMAIL/ZOHO_APP_PASSWORD or RESEND_API_KEY)";

  // 1. Try Zoho Mail SMTP when configured or injected in tests (unless resend-only dep passed)
  const smtpClient = deps?.smtp ?? (deps?.resend ? null : getSmtpTransporter());
  if (smtpClient) {
    try {
      const info = await smtpClient.sendMail({
        from,
        to: input.to.trim(),
        replyTo: input.replyTo ?? from,
        subject,
        html,
        text,
        attachments,
      });
      log.info("Invoice email sent via Zoho SMTP", {
        invoiceNumber: input.invoiceNumber,
        orderId: input.orderId,
        messageId: info.messageId ?? null,
      });
      return { ok: true, provider: "zoho", messageId: info.messageId };
    } catch (err) {
      zohoError = err instanceof Error ? err.message : String(err);
      lastError = `Zoho SMTP: ${zohoError}`;
      log.error("Zoho SMTP invoice email failed", {
        invoiceNumber: input.invoiceNumber,
        orderId: input.orderId,
        error: zohoError,
      });
    }
  }

  // 2. Fallback / primary Resend API when configured or injected in tests
  const resendClient = deps?.resend ?? getResendClient();
  if (resendClient) {
    try {
      const result = await resendClient.emails.send(
        {
          from,
          to: input.to.trim(),
          replyTo: input.replyTo ?? from,
          subject,
          html,
          text,
          attachments,
        },
        resendTimeout(),
      );

      if (result.error) {
        const msg = result.error.message || "Resend returned an error";
        const combinedError = zohoError ? `Zoho SMTP: ${zohoError} | Resend: ${msg}` : msg;
        log.error("Resend invoice email failed", {
          invoiceNumber: input.invoiceNumber,
          orderId: input.orderId,
          error: combinedError,
        });
        return { ok: false, error: combinedError };
      }

      log.info("Invoice email sent via Resend", {
        invoiceNumber: input.invoiceNumber,
        orderId: input.orderId,
        messageId: result.data?.id ?? null,
      });
      return { ok: true, provider: "resend", messageId: result.data?.id };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const combinedError = zohoError ? `Zoho SMTP: ${zohoError} | Resend: ${msg}` : msg;
      log.error("Resend invoice email exception", {
        invoiceNumber: input.invoiceNumber,
        orderId: input.orderId,
        error: combinedError,
      });
      return { ok: false, error: combinedError };
    }
  }

  return { ok: false, error: lastError };
}
