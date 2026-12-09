"use client";

import { useActionState, useState, useTransition } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy } from "lucide-react";
import { confirmTwoFactorSetupAction, startTwoFactorSetupAction } from "./actions";

type Started = { manualKey: string; otpauthUri: string };

export function TwoFactorSetup() {
  const [started, setStarted] = useState<Started | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, startTransition] = useTransition();
  const [state, confirmAction, confirming] = useActionState(confirmTwoFactorSetupAction, null);
  const [copied, setCopied] = useState(false);

  const begin = () =>
    startTransition(async () => {
      setStartError(null);
      const result = await startTwoFactorSetupAction();
      if (result.ok) setStarted({ manualKey: result.manualKey, otpauthUri: result.otpauthUri });
      else setStartError(result.error);
    });

  if (state?.backupCodes) {
    const text = state.backupCodes.join("\n");
    return (
      <div className="space-y-5">
        <p className="flex items-center gap-3 rounded-xl border border-[var(--lm-teal)]/25 bg-[var(--lm-teal-soft)] px-4 py-4 text-[13px] font-semibold text-[var(--lm-teal-deep)]">
          <Check size={18} aria-hidden="true" />
          Two-factor authentication is on.
        </p>
        <div>
          <h2 className="mb-1 text-[15px] font-semibold text-[var(--lm-ink-strong)]">Save your backup codes</h2>
          <p className="mb-3 text-[12px] leading-5 text-[var(--lm-muted)]">
            Each code signs you in once if you lose your phone. They are shown only now: store them in a password manager.
          </p>
          <ul className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--lm-border2)] p-4 font-mono text-[13px] text-[var(--lm-ink)]">
            {state.backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}
            className="mt-3 inline-flex min-h-11 items-center gap-2 text-[12px] font-semibold text-[var(--lm-teal-deep)]"
          >
            <Copy size={14} aria-hidden="true" />
            {copied ? "Copied" : "Copy codes"}
          </button>
        </div>
        {/* A full navigation, so the layout re-reads the account and stops redirecting here. */}
        <a href="/" className="lm-button-primary flex w-full items-center justify-center px-4">
          I have saved my codes. Continue
        </a>
      </div>
    );
  }

  if (!started) {
    return (
      <div className="space-y-4">
        <p className="text-[13px] leading-6 text-[var(--lm-ink)]">
          You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.
        </p>
        {startError ? <ErrorText>{startError}</ErrorText> : null}
        <button type="button" onClick={begin} disabled={starting} className="lm-button-primary w-full px-4">
          {starting ? "Preparing…" : "Set up two-factor authentication"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 text-[15px] font-semibold text-[var(--lm-ink-strong)]">1. Scan this code with your app</h2>
        <div className="inline-block rounded-xl bg-white p-3">
          <QRCodeSVG value={started.otpauthUri} size={196} aria-label="QR code for your authenticator app" />
        </div>
        <p className="mt-3 text-[12px] leading-5 text-[var(--lm-muted)]">Can&apos;t scan it? Enter this key in the app instead:</p>
        <p className="mt-1 select-all break-all font-mono text-[13px] text-[var(--lm-ink)]">{started.manualKey}</p>
      </section>

      <form action={confirmAction} className="space-y-4">
        <div>
          <label htmlFor="code" className="mb-2 block text-[15px] font-semibold text-[var(--lm-ink-strong)]">
            2. Enter the 6-digit code it shows
          </label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            required
            className="lm-input w-full px-4 font-mono text-[15px] tracking-[0.3em]"
          />
        </div>
        {state?.error ? <ErrorText>{state.error}</ErrorText> : null}
        <button type="submit" disabled={confirming} className="lm-button-primary w-full px-4">
          {confirming ? "Checking…" : "Turn on two-factor authentication"}
        </button>
      </form>
    </div>
  );
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-xl border border-[var(--lm-red)]/25 bg-[var(--lm-red-soft)] px-3.5 py-3 text-[12px] font-semibold leading-5 text-[var(--lm-red)]"
    >
      {children}
    </p>
  );
}
