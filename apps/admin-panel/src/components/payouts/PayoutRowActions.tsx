"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Download, Loader, RotateCcw, XCircle } from "lucide-react";
import { cancelPayoutAction, confirmPaidAction, failPayoutAction, markProcessingAction } from "@/app/(dashboard)/payouts/actions";
import { formatInr } from "@/lib/format";
import { Modal } from "./Modal";

type Status = "PENDING" | "PROCESSING" | "PAID" | "FAILED" | "CANCELLED";

export interface ActionablePayout {
  id: string;
  amount: number;
  status: Status;
  payoutReference: string | null;
  teacherName: string;
  methodLabel: string | null;
  destinationMasked: string | null;
  hasReceipt: boolean;
}

/** `datetime-local` value for "now" in the viewer's zone. */
function localNow(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

type Dialog = null | "paid" | "failed" | "cancelled";

export function PayoutRowActions({ payout }: { payout: ActionablePayout }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [utr, setUtr] = useState("");
  const [paidAt, setPaidAt] = useState(localNow);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const inFlight = useRef(false);

  function close() {
    if (pending) return;
    setDialog(null);
    setError(null);
  }

  function run(task: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    start(async () => {
      try {
        const res = await task();
        if (!res.ok) return setError(("error" in res && res.error) || "Something went wrong.");
        after?.();
        setDialog(null);
        router.refresh();
      } finally {
        inFlight.current = false;
      }
    });
  }

  const canProcess = payout.status === "PENDING";
  const canPay = payout.status === "PENDING" || payout.status === "PROCESSING";
  const canCancel = payout.status === "PENDING" || payout.status === "PROCESSING";
  const canReturn = payout.status === "PAID";

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {canProcess ? (
        <button type="button" className="lm-button-secondary lm-button-sm" disabled={pending} onClick={() => run(() => markProcessingAction(payout.id))}>
          <Loader size={13} aria-hidden="true" /> Start
        </button>
      ) : null}
      {canPay ? (
        <button type="button" className="lm-button-success lm-button-sm" onClick={() => setDialog("paid")}>
          <CheckCircle size={13} aria-hidden="true" /> Record payment
        </button>
      ) : null}
      {payout.hasReceipt ? (
        <a href={`/api/payouts/${payout.id}/receipt`} className="lm-button-secondary lm-button-sm" download>
          <Download size={13} aria-hidden="true" /> Receipt
        </a>
      ) : null}
      {canCancel ? (
        <button type="button" className="lm-button-ghost lm-button-sm" onClick={() => setDialog("cancelled")}>
          <XCircle size={13} aria-hidden="true" /> Cancel
        </button>
      ) : null}
      {payout.status === "PROCESSING" ? (
        <button type="button" className="lm-button-ghost lm-button-sm" onClick={() => setDialog("failed")}>
          Failed
        </button>
      ) : null}
      {canReturn ? (
        <button type="button" className="lm-button-ghost lm-button-sm" onClick={() => setDialog("failed")} title="The bank returned this transfer">
          <RotateCcw size={13} aria-hidden="true" /> Returned
        </button>
      ) : null}
      {!canProcess && !canPay && !payout.hasReceipt && !canReturn ? <span className="text-xs text-[var(--text-subtle)]">—</span> : null}
      {error && !dialog ? <p role="alert" className="basis-full text-right text-xs text-[var(--danger)]">{error}</p> : null}

      <Modal
        open={dialog === "paid"}
        onClose={close}
        busy={pending}
        title="Record the payment"
        description="Only do this after the money has left your bank. This marks the payout PAID, creates the receipt and emails the teacher."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => confirmPaidAction({ payoutId: payout.id, utr, paidAt: new Date(paidAt).toISOString() }));
          }}
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-[var(--surface-inset)] p-3 text-[13px]">
            <dt className="text-[var(--text-muted)]">Payout</dt><dd className="text-right font-mono text-[12px]">{payout.payoutReference ?? payout.id.slice(0, 8)}</dd>
            <dt className="text-[var(--text-muted)]">Teacher</dt><dd className="text-right">{payout.teacherName}</dd>
            <dt className="text-[var(--text-muted)]">Amount</dt><dd className="text-right font-semibold tabular-nums">{formatInr(payout.amount * 100)}</dd>
            <dt className="text-[var(--text-muted)]">Send to</dt><dd className="text-right">{payout.methodLabel} · <span className="font-mono text-[12px]">{payout.destinationMasked}</span></dd>
          </dl>
          <div>
            <label htmlFor={`utr-${payout.id}`} className="lm-label">Transaction reference (UTR)</label>
            <input id={`utr-${payout.id}`} className="lm-input font-mono" value={utr} onChange={(e) => setUtr(e.target.value)} required minLength={6} maxLength={60} autoComplete="off" spellCheck={false} placeholder="e.g. HDFCR52026120900123" autoFocus />
            <p className="mt-1 text-xs text-[var(--text-subtle)]">From your bank statement or UPI app. Each UTR can be used for one payout only.</p>
          </div>
          <div>
            <label htmlFor={`pd-${payout.id}`} className="lm-label">Payment date and time</label>
            <input id={`pd-${payout.id}`} type="datetime-local" className="lm-input" value={paidAt} max={localNow()} onChange={(e) => setPaidAt(e.target.value)} required />
          </div>
          {error ? <p role="alert" className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="lm-button-secondary" onClick={close} disabled={pending}>Back</button>
            <button type="submit" className="lm-button-success" disabled={pending || utr.trim().length < 6}>{pending ? "Recording…" : "Confirm payment"}</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={dialog === "failed" || dialog === "cancelled"}
        onClose={close}
        busy={pending}
        title={dialog === "cancelled" ? "Cancel this payout?" : payout.status === "PAID" ? "The bank returned this transfer" : "Mark this payout as failed"}
        description={
          dialog === "cancelled"
            ? "Use this if the payout was created by mistake and no money was sent. The amount goes back to the teacher's available balance."
            : "The amount goes back to the teacher's available balance and the teacher is told. You can start a new payout afterwards."
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => (dialog === "cancelled" ? cancelPayoutAction : failPayoutAction)({ payoutId: payout.id, reason }));
          }}
        >
          <div>
            <label htmlFor={`reason-${payout.id}`} className="lm-label">Reason</label>
            <textarea id={`reason-${payout.id}`} className="lm-input min-h-[88px]" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={500} autoFocus />
            <p className="mt-1 text-xs text-[var(--text-subtle)]">5 to 500 characters. Kept in the payout history and shown to the teacher.</p>
          </div>
          {error ? <p role="alert" className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="lm-button-secondary" onClick={close} disabled={pending}>Back</button>
            <button type="submit" className="lm-button-danger" disabled={pending || reason.trim().length < 5}>{pending ? "Saving…" : dialog === "cancelled" ? "Cancel payout" : "Mark failed"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
