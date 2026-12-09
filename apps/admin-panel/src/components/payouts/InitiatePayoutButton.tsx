"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banknote } from "lucide-react";
import { initiatePayoutAction } from "@/app/(dashboard)/payouts/actions";
import { formatInr } from "@/lib/format";
import { Modal } from "./Modal";

export interface PayableTeacherView {
  teacherId: string;
  name: string;
  available: number;
  methodLabel: string | null;
  destinationMasked: string | null;
  canPay: boolean;
}

const newKey = () => `pay-${crypto.randomUUID()}`;

/**
 * Reserve a payout for a teacher. The amount defaults to everything available
 * and can be lowered; the server re-checks it against the ledger under a lock,
 * so a stale page cannot overpay. One idempotency key per opened dialog means a
 * double click or a retry after a network error returns the same payout.
 */
export function InitiatePayoutButton({ teacher, label = "Pay" }: { teacher: PayableTeacherView; label?: string }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(teacher.available));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const key = useRef(newKey());
  const router = useRouter();

  const value = Number(amount);
  const valid = Number.isInteger(value) && value > 0 && value <= teacher.available;

  function close() {
    setOpen(false);
    setError(null);
    setDone(null);
    key.current = newKey();
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || pending) return;
    setError(null);
    start(async () => {
      const res = await initiatePayoutAction({ teacherId: teacher.teacherId, amount: value, idempotencyKey: key.current, note });
      if (!res.ok) return setError(res.error);
      setDone(res.reference ?? "created");
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        className="lm-button-primary lm-button-sm"
        disabled={!teacher.canPay || teacher.available <= 0}
        title={!teacher.canPay ? "Payment details are not verified" : teacher.available <= 0 ? "Nothing available" : undefined}
        onClick={() => {
          setAmount(String(teacher.available));
          setOpen(true);
        }}
      >
        <Banknote size={14} aria-hidden="true" /> {label}
      </button>
      <Modal open={open} onClose={close} busy={pending} title={`Start a payout for ${teacher.name}`} description="This reserves the amount so it cannot be offered twice. You then send the money from your bank and record the transaction reference.">
        {done ? (
          <div role="status" className="space-y-4">
            <p className="rounded-lg bg-[var(--success-soft,#e8f6ee)] p-3 text-sm text-[var(--text)]">
              Payout <span className="font-mono font-semibold">{done}</span> is reserved for {formatInr(value * 100)}. Transfer the money, then choose <strong>Record payment</strong> on the payout.
            </p>
            <button type="button" className="lm-button-primary w-full" onClick={close}>Done</button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-[var(--surface-inset)] p-3 text-[13px]">
              <dt className="text-[var(--text-muted)]">Available</dt><dd className="text-right font-semibold tabular-nums">{formatInr(teacher.available * 100)}</dd>
              <dt className="text-[var(--text-muted)]">Method</dt><dd className="text-right">{teacher.methodLabel ?? "—"}</dd>
              <dt className="text-[var(--text-muted)]">Destination</dt><dd className="text-right font-mono text-[12px]">{teacher.destinationMasked ?? "—"}</dd>
            </dl>
            <div>
              <label htmlFor={`amt-${teacher.teacherId}`} className="lm-label">Amount to pay (₹)</label>
              <input
                id={`amt-${teacher.teacherId}`}
                className="lm-input"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
                aria-invalid={!valid}
                aria-describedby={`amt-help-${teacher.teacherId}`}
                autoFocus
              />
              <p id={`amt-help-${teacher.teacherId}`} className={`mt-1 text-xs ${valid ? "text-[var(--text-subtle)]" : "text-[var(--danger)]"}`}>
                {valid ? "Whole rupees, up to the available balance." : `Enter a whole amount from 1 to ${teacher.available}.`}
              </p>
            </div>
            <div>
              <label htmlFor={`note-${teacher.teacherId}`} className="lm-label">Internal note (optional)</label>
              <input id={`note-${teacher.teacherId}`} className="lm-input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. November payout" />
            </div>
            {error ? <p role="alert" className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className="lm-button-secondary" onClick={close} disabled={pending}>Cancel</button>
              <button type="submit" className="lm-button-primary" disabled={!valid || pending}>{pending ? "Reserving…" : `Reserve ${valid ? formatInr(value * 100) : ""}`}</button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
