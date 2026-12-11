/**
 * Display helpers shared by the portal screens. Clock times follow the viewer's
 * locale; days and times are read in the zone the viewer chose.
 */
import { dayOffsetInZone, formatInZone } from "@repo/localization";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export const clock = (d: Date) => formatInZone(d, { hour: "numeric", minute: "2-digit" }, []);

const valid = (d: Date) => !Number.isNaN(d.getTime());
const dayOffset = (d: Date, now: number) => (valid(d) ? dayOffsetInZone(d, now) : NaN);
const yearOf = (d: Date | number) => formatInZone(d, { year: "numeric" });

export const sameDay = (a: Date, b: Date) => valid(a) && valid(b) && dayOffsetInZone(a, b) === 0;

/** "Today", "Tomorrow", "Yesterday", "Thu 24 Oct". */
export function dayLabel(d: Date, now: number) {
  const offset = dayOffset(d, now);
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  if (offset === -1) return "Yesterday";
  return formatInZone(d, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(yearOf(d) !== yearOf(now) ? { year: "numeric" as const } : {}),
  });
}

/** For mid-sentence use: "today", "tomorrow", "yesterday" or "on Thu 24 Oct". */
export function dayPhrase(d: Date, now: number) {
  const label = dayLabel(d, now);
  return ["Today", "Tomorrow", "Yesterday"].includes(label) ? label.toLowerCase() : `on ${label}`;
}

/** "in 8 min", "in 2 h 5 min", "in 3 days" — or "now" once it has started. */
export function countdown(target: Date, now: number) {
  const ms = target.getTime() - now;
  if (ms <= 0) return "now";
  const mins = Math.ceil(ms / MINUTE);
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `in ${hours} h${mins % 60 ? ` ${mins % 60} min` : ""}`;
  const days = Math.round(hours / 24);
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

/** Short relative time for lists: "Just now", "12m", "5h", "Yesterday", "19 Oct". */
export function ago(dateStr: string, now = Date.now()) {
  const d = new Date(dateStr);
  const mins = Math.floor((now - d.getTime()) / MINUTE);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  if (sameDay(d, new Date(now))) return `${Math.floor(mins / 60)}h ago`;
  if (dayOffset(d, now) === -1) return "Yesterday";
  return formatInZone(d, { day: "numeric", month: "short" });
}

/*
 * Numbers, coins and money.
 *
 * Every figure goes through Number() first, so a value that reaches the UI as
 * a string ("0500", "005") prints as 500 / 5 instead of keeping its padding,
 * and zero stays "0". Fixed-width values (clock times, OTP digits, invoice
 * numbers) are not numbers and must not use these helpers.
 *
 * Grouping is pinned to en-IN (₹1,00,000) and passed explicitly: a bare
 * toLocaleString() follows the runtime locale, which can differ between the
 * server render and the browser and shows up as a hydration mismatch.
 */
const NUMBER_LOCALE = "en-IN";
const PLACEHOLDER = "—";
const integerFormat = new Intl.NumberFormat(NUMBER_LOCALE, { maximumFractionDigits: 0 });

function toFinite(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 0 → "0", 5 → "5", "0500" → "500", 12500 → "12,500", unknown → "—". */
export function formatCount(value: unknown): string {
  const n = toFinite(value);
  // `+ 0` turns -0 into 0, so a rounded-away negative never prints as "-0".
  return n === null ? PLACEHOLDER : integerFormat.format(Math.round(n) + 0);
}

/** A coin (or whole-rupee) amount: "12,500". Same rules as formatCount. */
export const coins = formatCount;

/** Whole rupees from a rupee figure, e.g. a coin price at 1 coin = ₹1: 1500 → "₹1,500". */
export function formatRupees(rupees: unknown): string {
  const n = toFinite(rupees);
  return n === null ? PLACEHOLDER : `₹${integerFormat.format(Math.round(n) + 0)}`;
}

/** Paise with the fractional part kept, for invoices: 450050 → "₹4,500.50". */
export function formatRupeesExact(paise: unknown): string {
  const n = toFinite(paise);
  if (n === null) return PLACEHOLDER;
  return `₹${(n / 100).toLocaleString(NUMBER_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A rating out of 5, one decimal: 4.5 → "4.5", 4 → "4.0". No rating → "—". */
export function formatRating(value: unknown): string {
  const n = toFinite(value);
  return n === null || n <= 0 ? PLACEHOLDER : n.toFixed(1);
}

/** Hours with at most one decimal and no trailing ".0": 2 → "2", 2.5 → "2.5", 2.04 → "2". */
export function formatHours(value: unknown): string {
  const n = toFinite(value);
  return n === null ? PLACEHOLDER : String(+n.toFixed(1) + 0);
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}
