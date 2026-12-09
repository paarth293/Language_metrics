/**
 * One-time sign-in codes sent by email, for admins listed in
 * ADMIN_EMAIL_2FA_EMAILS (see usesEmailTwoFactor in ./two-factor).
 *
 *   * a code is only issued after the password was verified;
 *   * 6 digits, valid for 10 minutes, single use;
 *   * only a hash is stored (Redis, shared across serverless instances);
 *   * 5 wrong guesses burn the code;
 *   * at most 5 codes per admin per 10 minutes.
 *
 * Without REDIS_URL the store is per-process, which is only safe in local
 * development, so in production a missing REDIS_URL refuses to issue codes.
 */
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import Redis from "ioredis";
import { log } from "@repo/logger";
import { sendPlainEmail } from "@repo/auth/plain-email";
import { rateLimit } from "./rate-limit";

export const EMAIL_OTP_TTL_SECONDS = 10 * 60;
export const EMAIL_OTP_MAX_ATTEMPTS = 5;
const ISSUE_LIMIT = 5;

interface StoredCode {
  hash: string;
  attempts: number;
}

const memory = new Map<string, { value: StoredCode; expiresAt: number }>();

let client: Redis | null = null;
function getRedis(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (!client) {
    client = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableReadyCheck: false, connectTimeout: 2000 });
    client.on("error", (err) => log.error("[email-otp] Redis connection error", { error: err.message }));
  }
  return client;
}

const keyFor = (userId: string) => `admin:email-otp:${userId}`;
const hashCode = (userId: string, code: string) => createHash("sha256").update(`${userId}:${code}`).digest("hex");

function storeUnavailable(): boolean {
  return process.env.NODE_ENV === "production" && !process.env.REDIS_URL;
}

async function save(userId: string, value: StoredCode): Promise<void> {
  const redis = getRedis();
  if (redis) {
    await redis.set(keyFor(userId), JSON.stringify(value), "EX", EMAIL_OTP_TTL_SECONDS);
    return;
  }
  memory.set(keyFor(userId), { value, expiresAt: Date.now() + EMAIL_OTP_TTL_SECONDS * 1000 });
}

async function load(userId: string): Promise<StoredCode | null> {
  const redis = getRedis();
  if (redis) {
    const raw = await redis.get(keyFor(userId));
    return raw ? (JSON.parse(raw) as StoredCode) : null;
  }
  const entry = memory.get(keyFor(userId));
  if (!entry || entry.expiresAt <= Date.now()) {
    memory.delete(keyFor(userId));
    return null;
  }
  return entry.value;
}

async function remove(userId: string): Promise<void> {
  const redis = getRedis();
  if (redis) await redis.del(keyFor(userId));
  else memory.delete(keyFor(userId));
}

export type IssueResult = { ok: true } | { ok: false; error: string };

function renderEmail(code: string): { text: string; html: string } {
  const minutes = EMAIL_OTP_TTL_SECONDS / 60;
  const text = [
    "Language Metrics admin sign-in",
    "",
    `Your verification code is ${code}`,
    "",
    `It expires in ${minutes} minutes and can be used once. If you did not try to sign in, change your password.`,
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827;">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-top:4px solid #0f2a5c;border-radius:8px;padding:28px;">
<p style="margin:0 0 8px;font-size:12px;font-weight:600;color:#a07a24;letter-spacing:.06em;text-transform:uppercase;">Language Metrics admin</p>
<h1 style="margin:0 0 16px;font-size:18px;color:#0f2a5c;">Your sign-in code</h1>
<p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:.3em;color:#111827;">${code}</p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#374151;">It expires in ${minutes} minutes and can be used once. If you did not try to sign in, change your password.</p>
</div></body></html>`;
  return { text, html };
}

/** Generate a code, store its hash, and email the plain code to the admin. */
export async function issueEmailOtp(userId: string, email: string): Promise<IssueResult> {
  if (storeUnavailable()) {
    log.error("[email-otp] REDIS_URL is not set in production; cannot issue sign-in codes");
    return { ok: false, error: "Email verification is temporarily unavailable." };
  }

  const limited = await rateLimit(`email-otp:issue:${userId}`, { limit: ISSUE_LIMIT, windowMs: EMAIL_OTP_TTL_SECONDS * 1000 });
  if (!limited.ok) return { ok: false, error: "Too many codes requested. Wait a few minutes and try again." };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  try {
    await save(userId, { hash: hashCode(userId, code), attempts: 0 });
  } catch (err) {
    log.error("[email-otp] could not store code", { error: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: "Email verification is temporarily unavailable." };
  }

  const { text, html } = renderEmail(code);
  const sent = await sendPlainEmail({ to: email, subject: "Your Language Metrics admin sign-in code", text, html });
  if (!sent.ok) {
    await remove(userId).catch(() => undefined);
    log.error("[email-otp] could not send code", { error: sent.error });
    return { ok: false, error: "Could not send the verification code. Try again in a moment." };
  }
  return { ok: true };
}

/** Check a submitted code. Single use; 5 wrong guesses burn it. */
export async function verifyEmailOtp(userId: string, submitted: string): Promise<boolean> {
  const code = submitted.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return false;

  try {
    const stored = await load(userId);
    if (!stored) return false;

    const a = Buffer.from(stored.hash, "hex");
    const b = Buffer.from(hashCode(userId, code), "hex");
    if (a.length === b.length && timingSafeEqual(a, b)) {
      await remove(userId);
      return true;
    }

    if (stored.attempts + 1 >= EMAIL_OTP_MAX_ATTEMPTS) await remove(userId);
    else await save(userId, { ...stored, attempts: stored.attempts + 1 });
    return false;
  } catch (err) {
    log.error("[email-otp] verification failed", { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
