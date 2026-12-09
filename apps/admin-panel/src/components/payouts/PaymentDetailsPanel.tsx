"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { approveDetailsAction, rejectDetailsAction, revealDetailsAction, type RevealedDestination } from "@/app/(dashboard)/payouts/actions";
import { Modal } from "./Modal";
import { StatusBadge } from "./StatusBadge";

export interface DetailsView {
  status: "NOT_SUBMITTED" | "PENDING_VERIFICATION" | "VERIFIED" | "REJECTED";
  preferredMethod: "BANK_TRANSFER" | "UPI" | null;
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  accountNumberMasked: string | null;
  upiIdMasked: string | null;
  version: number | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
}

export interface DetailsEvent {
  id: string;
  action: string;
  detailsVersion: number;
  reason: string | null;
  at: string;
}

const EVENT_LABEL: Record<string, string> = {
  SUBMITTED: "Submitted by teacher",
  UPDATED: "Updated by teacher",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  VIEWED_FULL: "Full details viewed by an admin",
};

const REVEAL_SECONDS = 30;
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");

function Row({ label, value, mono = false }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <>
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className={`text-right ${mono ? "font-mono text-[12px]" : ""}`}>{value || "—"}</dd>
    </>
  );
}

/**
 * Payment details as an admin sees them: masked by default. "Reveal" fetches
 * the full values for one admin, logs it, and hides them again after 30 seconds
 * (or when the page is left). Approving or rejecting is tied to the version the
 * admin was looking at, so a teacher edit mid-review cannot be approved by mistake.
 */
export function PaymentDetailsPanel(props: { teacherId: string; view: DetailsView; events: DetailsEvent[] }) {
  // New details arrived (version changed): remount, so old secrets and their timer never carry over.
  return <PaymentDetailsPanelBody key={props.view.version} {...props} />;
}

function PaymentDetailsPanelBody({ teacherId, view, events }: { teacherId: string; view: DetailsView; events: DetailsEvent[] }) {
  const [revealed, setRevealed] = useState<RevealedDestination | null>(null);
  const [left, setLeft] = useState(0);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stopTimer, []);

  function hide() {
    stopTimer();
    setRevealed(null);
  }

  function reveal() {
    setError(null);
    start(async () => {
      const res = await revealDetailsAction(teacherId);
      if (!res.ok) return setError(res.error);
      setRevealed(res.details);
      setLeft(REVEAL_SECONDS);
      stopTimer();
      timer.current = setInterval(() => {
        setLeft((n) => {
          if (n <= 1) {
            hide();
            return 0;
          }
          return n - 1;
        });
      }, 1000);
      router.refresh(); // the view event shows in the history
    });
  }

  const has = view.status !== "NOT_SUBMITTED";
  const version = view.version;

  return (
    <section className="rounded-lg p-6" style={{ background: "var(--lm-surface)", border: "1px solid var(--border-strong)" }} aria-labelledby="pd-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="pd-title" className="text-lg font-semibold text-[var(--text)]">Payment details</h2>
        <StatusBadge status={view.status} />
      </div>

      {!has ? (
        <p className="text-sm text-[var(--text-muted)]">The teacher has not added bank or UPI details yet. Payouts are blocked until they do and an admin verifies them.</p>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <Row label="Preferred method" value={view.preferredMethod === "UPI" ? "UPI" : "Bank transfer"} />
            {view.preferredMethod === "BANK_TRANSFER" ? (
              <>
                <Row label="Account holder" value={revealed?.accountHolderName ?? view.accountHolderName} />
                <Row label="Bank" value={revealed?.bankName ?? view.bankName} />
                <Row label="IFSC" value={revealed?.ifsc ?? view.ifsc} mono />
                <Row label="Account number" value={revealed?.accountNumber ?? view.accountNumberMasked} mono />
              </>
            ) : (
              <Row label="UPI ID" value={revealed?.upiId ?? view.upiIdMasked} mono />
            )}
            <Row label="Submitted" value={fmt(view.submittedAt)} />
            {view.verifiedAt ? <Row label="Verified" value={fmt(view.verifiedAt)} /> : null}
          </dl>

          <p className="mt-3 text-xs text-[var(--text-subtle)]">
            Format checks only confirm the numbers look valid. They do not prove the account belongs to this teacher; confirm that before approving.
          </p>

          {view.status === "REJECTED" && view.rejectionReason ? (
            <p className="mt-3 rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]">Rejected: {view.rejectionReason}</p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2">
            {revealed ? (
              <button type="button" className="lm-button-secondary lm-button-sm" onClick={hide}>
                <EyeOff size={14} aria-hidden="true" /> Hide ({left}s)
              </button>
            ) : (
              <button type="button" className="lm-button-secondary lm-button-sm" onClick={reveal} disabled={pending}>
                <Eye size={14} aria-hidden="true" /> {pending ? "Checking…" : "Reveal full details"}
              </button>
            )}
            {view.status === "PENDING_VERIFICATION" && version !== null ? (
              <>
                <button
                  type="button"
                  className="lm-button-success lm-button-sm"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      setError(null);
                      const res = await approveDetailsAction({ teacherId, expectedVersion: version });
                      if (!res.ok) return setError(res.error);
                      router.refresh();
                    })
                  }
                >
                  <ShieldCheck size={14} aria-hidden="true" /> Approve
                </button>
                <button type="button" className="lm-button-danger lm-button-sm" disabled={pending} onClick={() => setRejecting(true)}>
                  Reject
                </button>
              </>
            ) : null}
          </div>
        </>
      )}
      {error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}

      {events.length > 0 ? (
        <div className="mt-5 border-t border-[var(--border-strong)] pt-4">
          <h3 className="mb-2 text-sm font-semibold text-[var(--text)]">Verification history</h3>
          <ol className="space-y-1.5 text-[13px]">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-x-3">
                <span>
                  {EVENT_LABEL[e.action] ?? e.action} <span className="text-[var(--text-subtle)]">(v{e.detailsVersion})</span>
                  {e.reason ? <span className="text-[var(--text-muted)]"> — {e.reason}</span> : null}
                </span>
                <time dateTime={e.at} className="text-[var(--text-subtle)]">{fmt(e.at)}</time>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <Modal open={rejecting} onClose={() => !pending && setRejecting(false)} busy={pending} title="Reject these payment details" description="The teacher is emailed this reason and asked to correct and resubmit. Payouts stay blocked until they are verified again.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (version === null) return;
            start(async () => {
              setError(null);
              const res = await rejectDetailsAction({ teacherId, expectedVersion: version, reason });
              if (!res.ok) return setError(res.error);
              setRejecting(false);
              setReason("");
              router.refresh();
            });
          }}
        >
          <div>
            <label htmlFor="reject-reason" className="lm-label">Reason</label>
            <textarea id="reject-reason" className="lm-input min-h-[88px]" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={500} autoFocus />
          </div>
          {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="lm-button-secondary" onClick={() => setRejecting(false)} disabled={pending}>Back</button>
            <button type="submit" className="lm-button-danger" disabled={pending || reason.trim().length < 5}>{pending ? "Rejecting…" : "Reject details"}</button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
