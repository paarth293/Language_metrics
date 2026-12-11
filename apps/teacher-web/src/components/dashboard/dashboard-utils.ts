import { formatInZone } from "@repo/localization";
import { formatCoinRupees, formatRupeesCompact } from "@/lib/format";

/** Shared formatting for the teacher dashboard widgets. Earnings arrive in coins (1 coin = ₹1). */

export const rupees = formatCoinRupees;

/** ₹1.2L / ₹45k style, for chart axes where the full figure would not fit. */
export const rupeesCompact = (coins: number) => formatRupeesCompact(coins * 100);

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
  return formatInZone(then, { day: "numeric", month: "short" });
}
