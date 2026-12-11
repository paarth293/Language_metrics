/**
 * src/lib/zoho-mailer.ts — Nodemailer transporter for Zoho Mail SMTP
 *
 * Uses the ZOHO_EMAIL account as SMTP auth and sends from the
 * verified alias no-reply@languagemetrics.in.
 *
 * Environment variables required:
 *   ZOHO_EMAIL          — SMTP auth username (riyansh.gupta@languagemetrics.in)
 *   ZOHO_APP_PASSWORD   — App-specific password for that account
 *   ZOHO_SMTP_HOST      — smtp.zoho.in
 *   ZOHO_SMTP_PORT      — 465 (SSL)
 *
 * Optional:
 *   EMAIL_SEND_TIMEOUT_MS  — overall time allowed for one message (default 15000)
 *   EMAIL_DELIVERY_MODE    — "mock" accepts without sending, "mock-fail" rejects.
 *                            For staging and load tests; ignored on a Vercel
 *                            production deployment.
 *   EMAIL_MOCK_LATENCY_MS  — pretend delivery time in mock mode
 */

import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { Resend, type CreateEmailRequestOptions } from "resend";
import { log } from "@repo/logger";
import { printForDevelopment } from "./dev-console";

/**
 * nodemailer's defaults (2 min to connect, 30 s for the greeting, 10 min idle)
 * would hold a request open far longer than any function should run.
 * Exported so tests can shorten them.
 */
export const SMTP_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 };

/** Resend has no timeout option; a signal passed with the request bounds it. */
const RESEND_TIMEOUT_MS = 10_000;
const DEFAULT_SEND_TIMEOUT_MS = 15_000;
/** One retry per provider, and only for failures that are temporary. */
const MAX_ATTEMPTS = 2;
const RETRY_BASE_DELAY_MS = 300;

/** No provider accepted the message. */
export class EmailDeliveryError extends Error {
  constructor() {
    super("No email provider accepted the message.");
    this.name = "EmailDeliveryError";
  }
}

/**
 * sent      — the provider accepted it
 * temporary — definitely not accepted; trying again may work
 * rejected  — definitely not accepted; try the next provider
 * unknown   — it may have been accepted, so sending again could duplicate it
 */
type Outcome = "sent" | "temporary" | "rejected" | "unknown";

let _transporter: Transporter | null = null;
let _resend: { key: string; client: Resend } | null = null;

function getTransporter(): Transporter | null {
  if (_transporter) return _transporter;

  const host = process.env.ZOHO_SMTP_HOST;
  const port = Number(process.env.ZOHO_SMTP_PORT || "465");
  const user = process.env.ZOHO_EMAIL;
  const pass = process.env.ZOHO_APP_PASSWORD;

  if (!host || !user || !pass) {
    return null;
  }

  _transporter = nodemailer.createTransport({
    pool: true,
    maxConnections: 3,
    host,
    port,
    secure: port === 465, // true for 465 (SSL), false for 587 (STARTTLS)
    auth: { user, pass },
    ...SMTP_TIMEOUTS,
  });

  return _transporter;
}

const FROM = process.env.EMAIL_FROM || `"Language Metrics" <no-reply@languagemetrics.in>`;

type Message = { to: string; subject: string; html: string };

function classifySmtpError(error: unknown): Outcome {
  const e = error as { responseCode?: number; code?: string; timeoutType?: string; message?: string };
  if (e.responseCode) return e.responseCode < 500 ? "temporary" : "rejected";
  if (e.timeoutType === "CONNECT_TIMEOUT" || e.timeoutType === "GREETING_TIMEOUT") return "rejected";
  if (e.code === "EDNS" || /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(e.message ?? "")) {
    return "temporary";
  }
  if (e.code === "EAUTH" || e.code === "ENOAUTH" || e.code === "EENVELOPE") return "rejected";
  // Anything else may have happened after the message was handed over.
  return "unknown";
}

async function sendWithZoho(transporter: Transporter, message: Message, timeLeftMs: number): Promise<Outcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      transporter
        .sendMail({ from: FROM, replyTo: FROM, ...message })
        .then((): Outcome => "sent"),
      new Promise<Outcome>((resolve) => {
        timer = setTimeout(() => resolve("unknown"), timeLeftMs);
      }),
    ]);
  } catch (error) {
    log.warn("[Zoho SMTP Warning] Failed to send email via Zoho", { error });
    return classifySmtpError(error);
  } finally {
    clearTimeout(timer);
  }
}

async function sendWithResend(
  apiKey: string,
  message: Message,
  idempotencyKey: string,
  timeLeftMs: number
): Promise<Outcome> {
  try {
    if (!_resend || _resend.key !== apiKey) {
      _resend = { key: apiKey, client: new Resend(apiKey) };
    }
    const from = process.env.EMAIL_FROM || "Language Metrics <onboarding@resend.dev>";
    const result = await _resend.client.emails.send({ from, ...message }, {
      idempotencyKey,
      signal: AbortSignal.timeout(Math.min(RESEND_TIMEOUT_MS, timeLeftMs)),
    } as CreateEmailRequestOptions); // `signal` is not in the SDK's option type
    if (result.data) {
      log.info("[Resend Email Success]", { to: message.to, id: result.data.id });
      return "sent";
    }
    log.warn("[Resend Email Warning]", { detail: result.error });
    const error = result.error as { name?: string; statusCode?: number | null } | null;
    if (!error?.statusCode) return "unknown";
    // A used-up daily quota is also a 429 but will not clear in a moment.
    if (error.name === "rate_limit_exceeded" || error.statusCode >= 500) return "temporary";
    return "rejected";
  } catch (err) {
    log.warn("[Resend Email Exception]", { error: err });
    return "unknown";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The mock mode in force, if any. Never honoured on a production deployment. */
function mockMode(): "mock" | "mock-fail" | null {
  const mode = process.env.EMAIL_DELIVERY_MODE?.trim();
  if (mode !== "mock" && mode !== "mock-fail") return null;
  if (process.env.VERCEL_ENV === "production") {
    log.error("[email] EMAIL_DELIVERY_MODE is ignored on a production deployment");
    return null;
  }
  return mode;
}

/**
 * Send an email through Zoho SMTP, falling back to the Resend API.
 *
 * Resolves only when a provider accepted the message. In production it throws
 * EmailDeliveryError otherwise; in local development it prints a notice (and
 * any code) to the terminal so sign-up can continue without a provider.
 *
 * @param to      — Recipient email address
 * @param subject — Email subject line
 * @param html    — Email body (HTML)
 */
export async function sendMail({ to, subject, html }: Message): Promise<void> {
  const mock = mockMode();
  if (mock) {
    await sleep(Number(process.env.EMAIL_MOCK_LATENCY_MS) || 0);
    if (mock === "mock-fail") throw new EmailDeliveryError();
    return;
  }

  const message = { to, subject, html };
  const configured = Number(process.env.EMAIL_SEND_TIMEOUT_MS);
  const deadline = Date.now() + (configured > 0 ? configured : DEFAULT_SEND_TIMEOUT_MS);
  const idempotencyKey = randomUUID();

  const providers: Array<(timeLeftMs: number) => Promise<Outcome>> = [];
  const transporter = getTransporter();
  if (transporter) providers.push((left) => sendWithZoho(transporter, message, left));
  const resendApiKey = process.env.RESEND_API_KEY;
  if (resendApiKey) providers.push((left) => sendWithResend(resendApiKey, message, idempotencyKey, left));

  providerLoop: for (const send of providers) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const timeLeft = deadline - Date.now();
      if (timeLeft <= 0) break providerLoop;

      const outcome = await send(timeLeft);
      if (outcome === "sent") return;
      if (outcome === "unknown") break providerLoop;
      if (outcome === "rejected" || attempt === MAX_ATTEMPTS) break;
      // Backoff with jitter, so a burst of failures does not retry in step.
      await sleep(RETRY_BASE_DELAY_MS * (0.5 + Math.random()));
    }
  }

  // Nothing delivered it. In production say so without the body (it may
  // hold an OTP); in local development print it so sign-up can continue.
  if (process.env.NODE_ENV === "production") {
    log.error("[email] No email provider delivered the message", { to, subject });
    throw new EmailDeliveryError();
  }
  const otpMatch = html.match(/>\s*(\d{6})\s*</);
  printForDevelopment([
    "[DEV EMAIL FALLBACK] Email dispatch requested",
    `To: ${to}`,
    `Subject: ${subject}`,
    ...(otpMatch?.[1] ? [`🔑 VERIFICATION OTP CODE: ${otpMatch[1]}`] : []),
  ]);
}
