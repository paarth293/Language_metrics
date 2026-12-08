"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { Coins, Minus, Plus, ShieldCheck } from "lucide-react";
import { formatInteger } from "@/lib/format";

type Direction = "CREDIT" | "DEBIT";

const MAX_SINGLE = 10_000;

const inputClass = "lm-input";

/**
 * Two-step form: fill in the adjustment, then review it and confirm with your
 * password (and 2FA code). The request id is fixed when the review step opens,
 * so resubmitting after a network error cannot apply the adjustment twice.
 */
export function CoinAdjustForm({
  userId,
  spendable,
  requiresTotp,
}: {
  userId: string;
  spendable: number;
  requiresTotp: boolean;
}) {
  const router = useRouter();
  const [direction, setDirection] = useState<Direction>("CREDIT");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [showTotp, setShowTotp] = useState(requiresTotp);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const amountNum = Number(amount);
  const amountValid = Number.isInteger(amountNum) && amountNum >= 1 && amountNum <= MAX_SINGLE;
  const debitTooLarge = direction === "DEBIT" && amountValid && amountNum > spendable;
  const reasonValid = reason.trim().length >= 10 && reason.trim().length <= 500;
  const canReview = amountValid && reasonValid && !debitTooLarge;

  function openReview() {
    setError(null);
    setSuccess(null);
    setRequestId(crypto.randomUUID());
  }

  function cancelReview() {
    setRequestId(null);
    setPassword("");
    setTotpCode("");
    setError(null);
  }

  async function confirm() {
    if (!requestId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetchWithRefresh(`/api/admin/users/${userId}/coins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          direction,
          amount: amountNum,
          reason: reason.trim(),
          requestId,
          password,
          totpCode: totpCode.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "TOTP_REQUIRED") setShowTotp(true);
        setError(data.message ?? "Adjustment failed.");
        return;
      }
      setSuccess(
        `${direction === "CREDIT" ? "Added" : "Removed"} ${formatInteger(amountNum)} coins. ` +
          `New spendable balance: ${formatInteger(data.balance.balance)}.`
      );
      setAmount("");
      setReason("");
      cancelReview();
      router.refresh();
    } catch {
      setError("Network error — nothing was lost. Press confirm again to retry safely.");
    } finally {
      setSubmitting(false);
    }
  }

  if (requestId) {
    return (
      <div className="space-y-3">
        <div className="rounded border lm-tone-warning p-3 text-sm">
          <p className="text-[var(--warning)] font-semibold mb-1">Confirm adjustment</p>
          <p className="text-[var(--text)]">
            {direction === "CREDIT" ? "Add" : "Remove"}{" "}
            <span className="font-bold tabular-nums">{formatInteger(amountNum)}</span> coins{" "}
            {direction === "CREDIT" ? "to" : "from"} this account.
          </p>
          <p className="text-[var(--text-muted)] text-xs mt-1 break-words">Reason: {reason.trim()}</p>
        </div>

        <label className="block">
          <span className="text-xs text-[var(--text-muted)]">Your admin password</span>
          <input
            type="password"
            autoComplete="current-password"
            className={`${inputClass} mt-1`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>

        {showTotp && (
          <label className="block">
            <span className="text-xs text-[var(--text-muted)]">Authenticator code</span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className={`${inputClass} mt-1 tracking-widest`}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
        )}

        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={cancelReview}
            disabled={submitting}
            className="lm-button-secondary flex-1"
          >
            Back
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={submitting || !password || (showTotp && totpCode.length !== 6)}
            className="lm-button-primary flex-1 disabled:cursor-not-allowed"
          >
            <ShieldCheck size={16} /> {submitting ? "Applying…" : "Confirm"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-[var(--text)] flex items-center gap-2">
        <Coins size={16} /> Adjust coins
      </p>

      <div className="grid grid-cols-2 gap-2">
        {(["CREDIT", "DEBIT"] as const).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDirection(d)}
            className={`flex items-center justify-center gap-1.5 py-2 rounded text-sm border transition-colors ${
              direction === d
                ? d === "CREDIT"
                  ? "lm-tone-success"
                  : "lm-tone-danger"
                : "bg-[var(--surface-2)] border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            {d === "CREDIT" ? <Plus size={14} /> : <Minus size={14} />}
            {d === "CREDIT" ? "Add" : "Remove"}
          </button>
        ))}
      </div>

      <label className="block">
        <span className="text-xs text-[var(--text-muted)]">Coins (1 – {formatInteger(MAX_SINGLE)})</span>
        <input
          type="number"
          min={1}
          max={MAX_SINGLE}
          step={1}
          className={`${inputClass} mt-1`}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      {debitTooLarge && (
        <p className="text-xs text-[var(--danger)]">Only {formatInteger(spendable)} spendable coins can be removed.</p>
      )}

      <label className="block">
        <span className="text-xs text-[var(--text-muted)]">Reason (shown in the ledger and audit log)</span>
        <textarea
          rows={2}
          maxLength={500}
          className={`${inputClass} mt-1 resize-none`}
          placeholder="e.g. Compensation for class cancelled by teacher"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {/* Say why Review is disabled instead of leaving the admin guessing. */}
      {!reasonValid && (
        <p className="text-xs text-[var(--text-muted)]">
          {reason.trim().length === 0
            ? "A reason is required (at least 10 characters)."
            : `${10 - reason.trim().length} more character${10 - reason.trim().length === 1 ? "" : "s"} needed.`}
        </p>
      )}
      {!amountValid && amount !== "" && (
        <p className="text-xs text-[var(--danger)]">Enter a whole number from 1 to {formatInteger(MAX_SINGLE)}.</p>
      )}

      {success && <p className="text-sm text-[var(--success)]">{success}</p>}

      <button
        type="button"
        onClick={openReview}
        disabled={!canReview}
        className="lm-button-primary w-full disabled:cursor-not-allowed"
      >
        Review
      </button>
    </div>
  );
}
