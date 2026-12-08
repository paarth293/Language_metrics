"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";

export function SyncInvoicesButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function handleSync() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/invoices/sync", { method: "POST" });
      const body = (await res.json().catch(() => null)) as
        | { createdOrChecked?: number; retried?: number; skipped?: boolean; message?: string }
        | null;
      if (!res.ok) {
        setMsg(body?.message || "Sync failed");
        return;
      }
      if (body?.skipped) {
        setMsg("Invoicing disabled");
      } else {
        setMsg(`Created ${body?.createdOrChecked ?? 0}, retried ${body?.retried ?? 0}`);
        router.refresh();
      }
    } catch {
      setMsg("Sync failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      {msg && (
        <span style={{ color: "var(--text-muted)" }} className="text-[12px]">
          {msg}
        </span>
      )}
      <button
        type="button"
        onClick={() => void handleSync()}
        disabled={busy}
        style={{ background: "var(--brand-gold)", color: "var(--on-gold)" }}
        className="px-4 py-2 rounded-lg text-[13px] font-bold hover:opacity-90 transition-opacity disabled:opacity-60"
      >
        {busy ? "Syncing..." : "Generate Missing Invoices"}
      </button>
    </div>
  );
}

export function InvoiceRowActions({
  invoiceId,
  hasEmail,
}: {
  invoiceId: string;
  hasEmail: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function handleResend() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/admin/invoices/${encodeURIComponent(invoiceId)}/resend`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => null)) as { emailStatus?: string; emailError?: string; message?: string } | null;
      if (!res.ok) {
        setStatusMsg(body?.message || "Resend failed");
        return;
      }
      if (body?.emailStatus === "SENT") {
        setStatusMsg("Sent");
      } else if (body?.emailStatus === "FAILED_EMAIL" && body?.emailError) {
        setStatusMsg(`Failed: ${body.emailError}`);
      } else {
        setStatusMsg(body?.emailStatus ?? "Done");
      }
      router.refresh();
    } catch {
      setStatusMsg("Resend failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <a
        href={`/api/admin/invoices/${encodeURIComponent(invoiceId)}/download`}
        target="_blank"
        rel="noopener noreferrer"
        style={{ border: "1px solid var(--border-strong)", color: "var(--text-muted)" }}
        className="px-3 py-1 rounded text-[12px] font-medium hover:bg-[var(--surface-inset)] hover:text-[var(--text)] transition-colors"
      >
        PDF
      </a>
      {hasEmail && (
        <button
          type="button"
          onClick={() => void handleResend()}
          disabled={busy}
          style={{ border: "1px solid var(--border-strong)", color: "var(--text-muted)" }}
          className="px-3 py-1 rounded text-[12px] font-medium hover:bg-[var(--surface-inset)] hover:text-[var(--text)] transition-colors disabled:opacity-60"
        >
          {busy ? "Sending..." : "Resend"}
        </button>
      )}
      {statusMsg && (
        <span style={{ color: "var(--text-subtle)" }} className="text-[11px]">
          {statusMsg}
        </span>
      )}
    </div>
  );
}

export function PaymentInvoiceCard({
  paymentId,
  paymentStatus,
  invoice,
}: {
  paymentId: string;
  paymentStatus: string;
  invoice: {
    id: string;
    invoiceNumber: string;
    status: string;
    emailStatus: string;
    lastError?: string | null;
  } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function handleGenerate() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/payments/${encodeURIComponent(paymentId)}/invoice`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => null)) as { invoiceNumber?: string; message?: string } | null;
      if (!res.ok) {
        setMsg(body?.message || "Could not generate invoice");
        return;
      }
      setMsg(body?.invoiceNumber ? `Invoice ${body.invoiceNumber} ready` : "Invoice ready");
      router.refresh();
    } catch {
      setMsg("Request failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    if (!invoice) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/invoices/${encodeURIComponent(invoice.id)}/resend`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => null)) as { emailStatus?: string; emailError?: string; message?: string } | null;
      if (!res.ok) {
        setMsg(body?.message || "Resend failed");
        return;
      }
      if (body?.emailStatus === "SENT") {
        setMsg("Invoice emailed");
      } else if (body?.emailStatus === "FAILED_EMAIL" && body?.emailError) {
        setMsg(`Email failed: ${body.emailError}`);
      } else {
        setMsg(`Email status: ${body?.emailStatus}`);
      }
      router.refresh();
    } catch {
      setMsg("Resend failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lm-panel overflow-hidden mt-6" aria-labelledby="payment-invoice-title">
      <div className="flex items-center justify-between border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)] px-5 py-3">
        <h2 id="payment-invoice-title" className="text-[14px] font-bold text-[var(--lm-ink-strong)]">
          GST Invoice
        </h2>
        <span className="lm-mono text-[12px] font-semibold text-[var(--lm-muted)]">
          {invoice ? invoice.invoiceNumber : "Not generated"}
        </span>
      </div>
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        {invoice ? (
          <div className="space-y-1">
            <p className="text-[13px] font-semibold text-[var(--lm-ink)]">
              Status: {invoice.status} · Email: {invoice.emailStatus}
            </p>
            {invoice.emailStatus === "FAILED_EMAIL" && invoice.lastError && !msg && (
              <p className="text-[12px] text-[var(--danger)]">Last error: {invoice.lastError}</p>
            )}
            {msg && <p className="text-[12px] text-[var(--lm-muted)]">{msg}</p>}
          </div>
        ) : (
          <div className="space-y-1">
            <p className="text-[13px] text-[var(--lm-muted)]">
              {paymentStatus === "SUCCESS"
                ? "No invoice recorded for this payment yet."
                : `Invoices are generated only for SUCCESS payments (current: ${paymentStatus}).`}
            </p>
            {msg && <p className="text-[12px] text-[var(--lm-muted)]">{msg}</p>}
          </div>
        )}

        <div className="flex items-center gap-2">
          {invoice ? (
            <>
              <a
                href={`/api/admin/invoices/${encodeURIComponent(invoice.id)}/download`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded border border-[var(--lm-line)] text-[12px] font-semibold text-[var(--lm-ink)] hover:bg-[var(--lm-paper-muted)]"
              >
                Download PDF
              </a>
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={busy}
                className="px-3 py-1.5 rounded border border-[var(--lm-line)] text-[12px] font-semibold text-[var(--lm-ink)] hover:bg-[var(--lm-paper-muted)] disabled:opacity-60"
              >
                {busy ? "Sending..." : "Resend Email"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={busy || paymentStatus !== "SUCCESS"}
              style={{ background: "var(--brand-gold)", color: "var(--on-gold)" }}
              className="px-3 py-1.5 rounded text-[12px] font-bold hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Generating..." : "Generate Invoice"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
