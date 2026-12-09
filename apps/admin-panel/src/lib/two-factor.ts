/**
 * Mandatory two-factor authentication for admins.
 *
 * The login flow has always checked a TOTP code for an admin who had 2FA on
 * (lib/auth-service.ts), but nothing let an admin turn it on, so in practice
 * every admin signed in with a password alone. Admins can refund payments,
 * approve payouts and adjust coin balances, so 2FA is now required:
 *
 *   * an admin without it is sent to TWO_FACTOR_SETUP_PATH by the page guard
 *     (lib/guards.ts) and refused by the API guard (lib/api-auth.ts);
 *   * setup is two steps: `beginSetup` stores a new secret, encrypted, while
 *     2FA is still off; `confirmSetup` turns it on only once the admin proves
 *     their app produces valid codes, and returns single-use backup codes
 *     that are shown once and stored hashed.
 *
 * It cannot be switched off in production. ADMIN_2FA_REQUIRED=false only
 * relaxes it in local development.
 */
import { db } from "@repo/database";
import { createTotpSecret, encryptSecret, generateBackupCodes, totpAuthUri, verifyTotpCode } from "./totp";

export const TWO_FACTOR_SETUP_PATH = "/settings/two-factor";

export const TWO_FACTOR_REQUIRED_MESSAGE = "Set up two-factor authentication before using the admin panel.";

export function twoFactorRequired(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === "production") return true;
  return env.ADMIN_2FA_REQUIRED !== "false";
}

/**
 * Admins who receive their second factor by email instead of an authenticator
 * app. A comma-separated list of admin emails in ADMIN_EMAIL_2FA_EMAILS. Such an
 * admin satisfies the mandatory-2FA rule without TOTP setup (lib/email-otp.ts).
 */
export function usesEmailTwoFactor(email: string, env: Record<string, string | undefined> = process.env): boolean {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return false;
  return (env.ADMIN_EMAIL_2FA_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(wanted);
}

/** Is this path the setup page (or under it), which an admin without 2FA may still open? */
export function isTwoFactorSetupPath(pathname: string): boolean {
  return pathname === TWO_FACTOR_SETUP_PATH || pathname.startsWith(`${TWO_FACTOR_SETUP_PATH}/`);
}

export type SetupFailure = { ok: false; error: string };

export interface SetupStarted {
  ok: true;
  /** For typing into the app by hand, grouped for readability. */
  manualKey: string;
  /** otpauth:// URI, drawn as a QR code by the page. Contains the secret: never log it. */
  otpauthUri: string;
}

export async function beginSetup(userId: string, email: string): Promise<SetupStarted | SetupFailure> {
  const secret = createTotpSecret();

  // Only while 2FA is off: an admin who has it on cannot silently swap the
  // secret (that would need a separate, re-authenticated reset).
  const stored = await db.user.updateMany({
    where: { id: userId, totpEnabled: false },
    data: { totpSecret: encryptSecret(secret) },
  });
  if (stored.count === 0) return { ok: false, error: "Two-factor authentication is already on for this account." };

  return {
    ok: true,
    manualKey: secret.replace(/(.{4})(?=.)/g, "$1 "),
    otpauthUri: totpAuthUri(secret, email),
  };
}

export interface SetupConfirmed {
  ok: true;
  backupCodes: string[];
}

export async function confirmSetup(userId: string, code: string): Promise<SetupConfirmed | SetupFailure> {
  const token = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(token)) return { ok: false, error: "Enter the 6-digit code from your authenticator app." };

  const user = await db.user.findUnique({ where: { id: userId }, select: { totpEnabled: true, totpSecret: true } });
  if (!user) return { ok: false, error: "Account not found." };
  if (user.totpEnabled) return { ok: false, error: "Two-factor authentication is already on for this account." };
  if (!user.totpSecret) return { ok: false, error: "Setup has expired. Start again." };

  if (!(await verifyTotpCode(user.totpSecret, token))) {
    return { ok: false, error: "That code is not valid. Check the time on your phone and try the newest code." };
  }

  const { plain, hashes } = await generateBackupCodes();

  // Conditional on the secret that was verified: if setup was restarted in
  // another tab meanwhile, this matches nothing and the admin starts again.
  const enabled = await db.user.updateMany({
    where: { id: userId, totpEnabled: false, totpSecret: user.totpSecret },
    data: { totpEnabled: true, backupCodes: hashes },
  });
  if (enabled.count === 0) return { ok: false, error: "Setup was restarted elsewhere. Start again." };

  return { ok: true, backupCodes: plain };
}
