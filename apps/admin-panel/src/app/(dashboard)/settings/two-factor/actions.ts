"use server";

import { headers } from "next/headers";
import { requireAdmin } from "@/lib/guards";
import { auditLog, recordSecurityEvent } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { beginSetup, confirmSetup, type SetupFailure, type SetupStarted } from "@/lib/two-factor";

async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function startTwoFactorSetupAction(): Promise<SetupStarted | SetupFailure> {
  const admin = await requireAdmin();
  const result = await beginSetup(admin.id, admin.email);
  if (result.ok) await auditLog({ adminId: admin.id, ip: await clientIp() }, "TOTP_SETUP_STARTED", admin.id);
  return result;
}

export type ConfirmState = { error?: string; backupCodes?: string[] } | null;

export async function confirmTwoFactorSetupAction(_prev: ConfirmState, formData: FormData): Promise<ConfirmState> {
  const admin = await requireAdmin();
  const ip = await clientIp();

  // Six digits is a million guesses: cap attempts per admin.
  const limited = await rateLimit(`2fa-setup:${admin.id}`, { limit: 10, windowMs: 15 * 60_000 });
  if (!limited.ok) return { error: "Too many attempts. Wait 15 minutes and try again." };

  const result = await confirmSetup(admin.id, String(formData.get("code") ?? ""));
  if (!result.ok) return { error: result.error };

  await auditLog({ adminId: admin.id, ip }, "TOTP_ENABLED", admin.id);
  await recordSecurityEvent("TOTP_ENABLED", "INFO", { adminEmail: admin.email }, admin.id, ip);
  return { backupCodes: result.backupCodes };
}
