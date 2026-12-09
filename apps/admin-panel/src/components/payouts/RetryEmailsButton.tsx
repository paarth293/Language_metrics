"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mail } from "lucide-react";
import { retryFinancialEmailsAction } from "@/app/(dashboard)/payouts/actions";

/** Re-send teacher emails that did not go out. Payouts are never affected by an email failing. */
export function RetryEmailsButton({ waiting }: { waiting: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  if (waiting === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-3 text-[13px]">
      <Mail size={16} aria-hidden="true" className="text-[var(--warning)]" />
      <p className="flex-1 text-[var(--text)]">
        <strong>{waiting}</strong> teacher email{waiting === 1 ? " is" : "s are"} waiting to be sent. Payouts are not affected; failed sends are retried automatically.
      </p>
      <button
        type="button"
        className="lm-button-secondary lm-button-sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await retryFinancialEmailsAction();
            setMsg(res.ok ? `Sent ${res.sent}, ${res.remaining} still waiting.` : res.error);
            router.refresh();
          })
        }
      >
        {pending ? "Sending…" : "Retry now"}
      </button>
      {msg ? <p role="status" className="basis-full text-xs text-[var(--text-muted)]">{msg}</p> : null}
    </div>
  );
}
