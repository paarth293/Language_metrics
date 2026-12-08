"use client";

import type { Payout } from "@repo/database";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createPayout } from "@/app/(dashboard)/teachers/[id]/actions";
import { formatInteger } from "@/lib/format";

export function TeacherPayoutCard({ teacherId, payouts }: { teacherId: string, payouts: Pick<Payout, "id" | "transactionRef" | "amount" | "createdAt" | "status">[] }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const handleAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || Number(amount) <= 0) return;
    setLoading(true);
    setError(null);
    try {
      await createPayout(teacherId, Number(amount), note || "Bonus");
      setAmount("");
      setNote("");
      router.refresh();
    } catch {
      setError("Failed to allocate payout. Check the amount and try again.");
    } finally {
      setLoading(false);
    }
  };

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div style={cardStyle} className="rounded-lg p-6 mt-6">
      <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Payouts & Bonuses</h2>

      <form onSubmit={handleAllocate} className="mb-6 space-y-3 pb-6 border-b border-[var(--border-strong)]">
        <div>
          <label htmlFor="payout-amount" className="lm-label">Amount (₹)</label>
          <input
            id="payout-amount"
            type="number"
            value={amount}
            onChange={e => setAmount(e.target.value)}
            className="lm-input"
            placeholder="e.g. 500"
            required
            min="1"
          />
        </div>
        <div>
          <label htmlFor="payout-note" className="lm-label">Note / Reference</label>
          <input
            id="payout-note"
            type="text"
            value={note}
            onChange={e => setNote(e.target.value)}
            className="lm-input"
            placeholder="e.g. Performance Bonus"
            required
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-[var(--danger)]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={loading}
          className="lm-button-primary w-full"
        >
          {loading ? "Allocating..." : "Allocate Payout / Bonus"}
        </button>
      </form>

      <h3 className="text-sm font-semibold text-[var(--text)] mb-3">Recent Payouts</h3>
      {payouts.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">No payouts allocated yet.</p>
      ) : (
        <ul className="space-y-3">
          {payouts.map((p) => (
            <li key={p.id} className="text-sm border-b border-[var(--border-strong)] pb-2 last:border-0 last:pb-0">
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text)]">{p.transactionRef || "Payout"}</span>
                <span className="tabular-nums font-medium text-[var(--success)]">
                  +₹{formatInteger(p.amount)}
                </span>
              </div>
              <div className="flex justify-between items-center mt-1">
                <p className="text-xs text-[var(--text-subtle)]">{new Date(p.createdAt).toLocaleDateString("en-IN")}</p>
                <span className="text-[11px] uppercase font-bold lm-tone-info border px-1.5 py-0.5 rounded">
                  {p.status}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
