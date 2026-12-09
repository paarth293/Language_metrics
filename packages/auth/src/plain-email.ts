/**
 * @repo/auth/plain-email — send a simple transactional email (no attachments).
 *
 * Same providers and environment as ./invoice-email: Zoho Mail SMTP when
 * ZOHO_SMTP_HOST / ZOHO_EMAIL / ZOHO_APP_PASSWORD are set, then Resend when
 * RESEND_API_KEY is set. Never logs the recipient address or the body (the body
 * can hold a one-time code).
 */

import nodemailer, { type Transporter } from "nodemailer";
import { Resend, type CreateEmailRequestOptions } from "resend";
import { log } from "@repo/logger";

const RESEND_TIMEOUT_MS = 10_000;
const SMTP_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 };

export interface SendPlainEmailInput {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Falls back to EMAIL_FROM, then INVOICE_EMAIL_FROM. */
  from?: string;
  /** Optional files (e.g. a payout receipt PDF). Omitted by every existing caller. */
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

export type SendPlainEmailResult = { ok: true; provider: "zoho" | "resend" } | { ok: false; error: string };

let _smtp: Transporter | null = null;
let _resend: Resend | null = null;

function getSmtp(): Transporter | null {
  if (_smtp) return _smtp;
  const host = process.env.ZOHO_SMTP_HOST?.trim();
  const user = process.env.ZOHO_EMAIL?.trim();
  const pass = process.env.ZOHO_APP_PASSWORD?.trim();
  if (!host || !user || !pass) return null;
  const port = Number.parseInt(process.env.ZOHO_SMTP_PORT?.trim() || "465", 10) || 465;
  _smtp = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, ...SMTP_TIMEOUTS });
  return _smtp;
}

function getResend(): Resend | null {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return null;
  if (!_resend) _resend = new Resend(key);
  return _resend;
}

export async function sendPlainEmail(input: SendPlainEmailInput): Promise<SendPlainEmailResult> {
  const from = input.from?.trim() || process.env.EMAIL_FROM?.trim() || process.env.INVOICE_EMAIL_FROM?.trim();
  if (!from) return { ok: false, error: "No sender configured (set EMAIL_FROM or INVOICE_EMAIL_FROM)" };
  const to = input.to?.trim();
  if (!to) return { ok: false, error: "Recipient email is missing" };

  let lastError = "No email provider configured (set ZOHO_SMTP_HOST/ZOHO_EMAIL/ZOHO_APP_PASSWORD or RESEND_API_KEY)";

  const smtp = getSmtp();
  if (smtp) {
    try {
      await smtp.sendMail({ from, to, subject: input.subject, text: input.text, html: input.html, ...(input.attachments ? { attachments: input.attachments } : {}) });
      return { ok: true, provider: "zoho" };
    } catch (err) {
      lastError = `Zoho SMTP: ${err instanceof Error ? err.message : String(err)}`;
      log.error("Zoho SMTP email failed", { subject: input.subject, error: lastError });
    }
  }

  const resend = getResend();
  if (resend) {
    try {
      const result = await resend.emails.send(
        {
          from,
          to,
          subject: input.subject,
          text: input.text,
          html: input.html,
          ...(input.attachments ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content })) } : {}),
        },
        { signal: AbortSignal.timeout(RESEND_TIMEOUT_MS) } as CreateEmailRequestOptions,
      );
      if (result.error) {
        lastError = `${lastError === "No email provider configured (set ZOHO_SMTP_HOST/ZOHO_EMAIL/ZOHO_APP_PASSWORD or RESEND_API_KEY)" ? "" : `${lastError} | `}Resend: ${result.error.message || "error"}`;
        log.error("Resend email failed", { subject: input.subject, error: lastError });
        return { ok: false, error: lastError };
      }
      return { ok: true, provider: "resend" };
    } catch (err) {
      lastError = `Resend: ${err instanceof Error ? err.message : String(err)}`;
      log.error("Resend email exception", { subject: input.subject, error: lastError });
      return { ok: false, error: lastError };
    }
  }

  return { ok: false, error: lastError };
}
