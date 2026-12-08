/** Shared formatting for the teacher dashboard widgets. Amounts arrive in paise. */

export const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;

/** ₹1.2L / ₹45k style, for chart axes where the full figure would not fit. */
export function rupeesCompact(paise: number) {
  const r = paise / 100;
  if (r >= 10_000_000) return `₹${+(r / 10_000_000).toFixed(1)}Cr`;
  if (r >= 100_000) return `₹${+(r / 100_000).toFixed(1)}L`;
  if (r >= 1_000) return `₹${+(r / 1_000).toFixed(1)}k`;
  return `₹${Math.round(r)}`;
}

/** Percentage change from `previous` to `current`; null when there is nothing to compare against. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/** "just now", "5 min ago", "3 h ago", "Yesterday", "12 Oct". */
export function timeAgo(iso: string, now: number) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const mins = Math.round((now - then) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
