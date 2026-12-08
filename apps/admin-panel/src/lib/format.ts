/**
 * Display formatting for the admin portal.
 *
 * Rules every helper follows:
 *  - Numbers are never zero-padded ("5", not "05"; "0", not "00").
 *  - Non-finite values (NaN, ±Infinity, null, undefined) render as an em dash
 *    instead of leaking "NaN" or "undefined" into the UI.
 *  - Negative zero renders as "0", never "-0".
 *  - Grouping follows the Indian system (en-IN), matching the INR-first platform.
 *
 * Fixed-width identifiers, dates, clock times and OTPs are NOT numbers for
 * display purposes — leave their leading zeros alone and don't route them here.
 */

export const EMPTY_VALUE = "—";

type Maybe = number | null | undefined;

const isFiniteNumber = (n: Maybe): n is number => typeof n === "number" && Number.isFinite(n);

/** Collapses -0 to 0 so it can't print as "-0". */
const clean = (n: number) => (Object.is(n, -0) || n === 0 ? 0 : n);

/** 1234567 → "12,34,567". */
export function formatInteger(value: Maybe): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  return clean(Math.round(value)).toLocaleString("en-IN");
}

/** Plain decimal with at most `maxFractionDigits` places and no trailing zeros. */
export function formatDecimal(value: Maybe, maxFractionDigits = 2): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  return clean(value).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: maxFractionDigits });
}

/** 12.4 → "12.4%". Input is already a percentage, not a 0–1 ratio. */
export function formatPercent(value: Maybe, maxFractionDigits = 1): string {
  if (!isFiniteNumber(value)) return EMPTY_VALUE;
  return `${formatDecimal(value, maxFractionDigits)}%`;
}

/**
 * Rupees from an amount stored in paise. Whole-rupee amounts show no decimals
 * ("₹500"); amounts with a paise part show exactly two ("₹500.50").
 */
export function formatInr(paise: Maybe): string {
  if (!isFiniteNumber(paise)) return EMPTY_VALUE;
  const rupees = clean(paise) / 100;
  const whole = Number.isInteger(rupees);
  const text = Math.abs(rupees).toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
  return `${rupees < 0 ? "-" : ""}₹${text}`;
}

/** Compact rupees for tight spaces (stat tiles, chart axes): ₹950, ₹1.5k, ₹2.4L, ₹1.2Cr. */
export function formatInrCompact(paise: Maybe): string {
  if (!isFiniteNumber(paise)) return EMPTY_VALUE;
  const rupees = clean(paise) / 100;
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? "-" : "";
  const trim = (n: number) => String(Number(n.toFixed(1)));
  if (abs >= 10_000_000) return `${sign}₹${trim(abs / 10_000_000)}Cr`;
  if (abs >= 100_000) return `${sign}₹${trim(abs / 100_000)}L`;
  if (abs >= 1_000) return `${sign}₹${trim(abs / 1_000)}k`;
  return formatInr(paise);
}

/** "08 Dec 2026" — fixed locale so server and browser render identically. */
export function formatDate(value: Date | string | number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return EMPTY_VALUE;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** "08 Dec 2026, 14:05" (IST, 24-hour — the zero padding in clock times is intentional). */
export function formatDateTime(value: Date | string | number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return EMPTY_VALUE;
  return `${formatDate(d)}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })}`;
}
