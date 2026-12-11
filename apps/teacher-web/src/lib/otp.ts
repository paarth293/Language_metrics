/**
 * src/lib/otp.ts — OTP generation & verification helpers
 *
 * Codes are stored as HMAC-SHA256, not bcrypt. A 6-digit code has only a
 * million values, so a slow hash does not protect a leaked store; what does is
 * a key the store does not hold, plus the short expiry and the guess limit.
 * bcrypt cost ~130 ms of CPU per code, which stalls a registration burst.
 *
 * Passwords are unaffected and still use bcrypt.
 */

import crypto from "crypto";
import bcrypt from "bcryptjs";

const PREFIX = "h1:";

const globalKey = globalThis as unknown as { __lmDevOtpKey?: Buffer };

/** OTP_HMAC_SECRET if set, otherwise derived from the JWT signing key. */
function hmacKey(): Buffer {
  const secret = process.env.OTP_HMAC_SECRET?.trim() || process.env.JWT_PRIVATE_KEY?.trim();
  if (secret) return crypto.createHmac("sha256", secret).update("lm:otp:v1").digest();
  if (process.env.NODE_ENV === "production") {
    throw new Error("OTP_HMAC_SECRET or JWT_PRIVATE_KEY must be set.");
  }
  return (globalKey.__lmDevOtpKey ??= crypto.randomBytes(32));
}

/** Context for codes kept in the EmailVerificationCode table. */
export const emailCodeContext = (userId: string) => `email-verification:${userId}`;
/** Context for password reset codes kept on the User row. */
export const passwordResetContext = (userId: string) => `password-reset:${userId}`;

/**
 * Generate a cryptographically random 6-digit numeric OTP.
 * Always returns exactly 6 digits (range: 100000–999999).
 */
export function generateOtp(): string {
  return crypto.randomInt(100_000, 1_000_000).toString();
}

function digest(otp: string, context: string): string {
  return PREFIX + crypto.createHmac("sha256", hmacKey()).update(`${context}\n${otp}`).digest("hex");
}

/**
 * Hash an OTP for storage. `context` says what the code is for and whose it is
 * (e.g. "registration:a@b.com"), so a stored hash is useless anywhere else.
 */
export async function hashOtp(otp: string, context: string): Promise<string> {
  return digest(otp, context);
}

/** Compare a plaintext OTP with a stored hash in constant time. */
export async function compareOtp(otp: string, hash: string, context: string): Promise<boolean> {
  // Codes issued by the previous release are bcrypt hashes; they expire
  // within minutes of a deployment.
  if (hash.startsWith("$2")) return bcrypt.compare(otp, hash);

  const expected = Buffer.from(digest(otp, context));
  const actual = Buffer.from(hash);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
