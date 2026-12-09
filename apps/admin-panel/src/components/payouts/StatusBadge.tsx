const TONES = new Map<string, { cls: string; label: string }>(Object.entries({
  PENDING: { cls: "lm-tone-warning", label: "Pending" },
  PROCESSING: { cls: "lm-tone-info", label: "Processing" },
  PAID: { cls: "lm-tone-success", label: "Paid" },
  FAILED: { cls: "lm-tone-danger", label: "Failed" },
  CANCELLED: { cls: "lm-tone-neutral", label: "Cancelled" },
  NOT_SUBMITTED: { cls: "lm-tone-neutral", label: "Not submitted" },
  PENDING_VERIFICATION: { cls: "lm-tone-warning", label: "Awaiting verification" },
  VERIFIED: { cls: "lm-tone-success", label: "Verified" },
  REJECTED: { cls: "lm-tone-danger", label: "Rejected" },
}));

/** One badge for payout statuses and payment-details statuses, so colour always means the same thing. */
export function StatusBadge({ status }: { status: string }) {
  const t = TONES.get(status) ?? { cls: "lm-tone-neutral", label: status };
  return <span className={`inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-semibold ${t.cls}`}>{t.label}</span>;
}
