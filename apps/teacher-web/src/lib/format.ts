/**
 * Display formatting for numbers, coins and money in the teacher app.
 *
 * Every figure goes through Number() first, so a value that reaches the UI as a
 * string ("0500", "007") prints as 500 / 7 instead of keeping its padding.
 * Fixed-width values (clock times, OTP digits, invoice numbers) are NOT numbers
 * and must not use these helpers.
 *
 * All grouping is en-IN, matching the rupee figures the app already showed
 * (₹1,00,000), and is passed explicitly so the server render and the browser
 * agree. A bare toLocaleString() follows the runtime locale and can differ
 * between the two, which React reports as a hydration mismatch.
 */

const LOCALE = "en-IN";
const PLACEHOLDER = "—";

const integerFormat = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

function toFinite(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 0 → "0", 5 → "5", "0500" → "500", 12500 → "12,500", unknown → "—". */
export function formatCount(value: unknown): string {
  const n = toFinite(value);
  // Normalise -0 so a rounded-away negative never prints as "-0".
  return n === null ? PLACEHOLDER : integerFormat.format(Math.round(n) + 0);
}

/**
 * A coin amount. With `signed`, credits get an explicit "+" and debits a "−"
 * (U+2212, the same width as "+"); zero stays unsigned.
 */
export function formatCoins(value: unknown, options: { signed?: boolean } = {}): string {
  const n = toFinite(value);
  if (n === null) return PLACEHOLDER;
  const rounded = Math.round(n) + 0;
  if (!options.signed || rounded === 0) return integerFormat.format(rounded);
  return `${rounded > 0 ? "+" : "−"}${integerFormat.format(Math.abs(rounded))}`;
}

/** Amounts are stored in paise. 450000 → "₹4,500", 0 → "₹0". Whole rupees. */
export function formatRupees(paise: unknown): string {
  const n = toFinite(paise);
  return n === null ? PLACEHOLDER : `₹${integerFormat.format(Math.round(n / 100) + 0)}`;
}

/**
 * Rupees for an amount stored in coins (1 coin = ₹1): class prices, teacher
 * earnings, commission and payouts. 700 → "₹700". `formatRupees` is for paise
 * and would show the same 700 as "₹7", so earnings must never go through it.
 */
export function formatCoinRupees(coins: unknown): string {
  const n = toFinite(coins);
  return n === null ? PLACEHOLDER : `₹${integerFormat.format(Math.round(n) + 0)}`;
}

/** Paise with the fractional part kept, for invoices: 450050 → "₹4,500.50". */
export function formatRupeesExact(paise: unknown): string {
  const n = toFinite(paise);
  if (n === null) return PLACEHOLDER;
  return `₹${(n / 100).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** ₹1.2L / ₹45k, for chart axes where the full figure would not fit. */
export function formatRupeesCompact(paise: unknown): string {
  const n = toFinite(paise);
  if (n === null) return PLACEHOLDER;
  const r = n / 100;
  if (r >= 10_000_000) return `₹${+(r / 10_000_000).toFixed(1)}Cr`;
  if (r >= 100_000) return `₹${+(r / 100_000).toFixed(1)}L`;
  if (r >= 1_000) return `₹${+(r / 1_000).toFixed(1)}k`;
  return `₹${Math.round(r)}`;
}

/** A rating out of 5, one decimal: 4.5 → "4.5", 4 → "4.0". No rating → "—". */
export function formatRating(value: unknown): string {
  const n = toFinite(value);
  return n === null || n <= 0 ? PLACEHOLDER : n.toFixed(1);
}
