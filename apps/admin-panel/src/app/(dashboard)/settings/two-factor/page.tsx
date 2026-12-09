import { ShieldCheck } from "lucide-react";
import { db } from "@repo/database";
import { requireAdmin } from "@/lib/guards";
import { TwoFactorSetup } from "./two-factor-setup";

export const dynamic = "force-dynamic";

export default async function TwoFactorPage() {
  const admin = await requireAdmin();
  const user = await db.user.findUnique({ where: { id: admin.id }, select: { totpEnabled: true } });
  const enabled = Boolean(user?.totpEnabled);

  return (
    <div className="mx-auto max-w-[560px] px-6 py-12">
      <div className="mb-8">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[var(--lm-teal-soft)] text-[var(--lm-teal-deep)]">
          <ShieldCheck size={20} aria-hidden="true" />
        </div>
        <h1 className="text-[28px] font-semibold tracking-[-0.04em] text-[var(--lm-ink-strong)]">
          Two-factor authentication
        </h1>
        <p className="mt-1 text-[13px] leading-6 text-[var(--lm-muted)]">
          {enabled
            ? "Two-factor authentication is on. Each sign-in asks for a code from your authenticator app."
            : "Admin accounts can move money and see personal data, so every admin must sign in with a code from an authenticator app as well as a password. This takes about a minute."}
        </p>
      </div>

      {enabled ? (
        <p className="rounded-xl border border-[var(--lm-teal)]/25 bg-[var(--lm-teal-soft)] px-4 py-4 text-[13px] font-semibold text-[var(--lm-teal-deep)]">
          Lost your phone? Sign in with one of your backup codes. If you have lost those too, contact the engineering
          team to reset your two-factor authentication.
        </p>
      ) : (
        <TwoFactorSetup />
      )}
    </div>
  );
}
