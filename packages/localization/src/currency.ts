/**
 * Showing INR prices in someone's own currency.
 *
 * INR is the accounting currency: coins are pegged to it and Cashfree charges
 * in it. Everything here produces an ESTIMATE for display. Nothing returned
 * from this file is ever sent back to the server as an amount to charge.
 */
import Decimal from "decimal.js";
import { CURRENCIES, type CurrencyInfo } from "@repo/currency";

export const BASE_CURRENCY = "INR";

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/**
 * Currencies a person may choose to SEE prices in. Wider than the list a
 * teacher may price in (@repo/currency), which is limited to what the booking
 * rate source can convert. To add one: add a line here, provided the exchange
 * rate provider publishes it.
 */
const EXTRA_DISPLAY: readonly CurrencyInfo[] = [{ code: "AED", symbol: "AED", label: "UAE Dirham", decimals: 2 }];

const FIRST = ["INR", "USD", "GBP", "EUR", "AED", "CAD", "AUD", "SGD"];

export const DISPLAY_CURRENCIES: readonly CurrencyInfo[] = [...CURRENCIES, ...EXTRA_DISPLAY].sort((a, b) => {
  const rank = (c: string) => (FIRST.includes(c) ? FIRST.indexOf(c) : FIRST.length);
  return rank(a.code) - rank(b.code);
});

const BY_CODE = new Map(DISPLAY_CURRENCIES.map((c) => [c.code, c]));

export function isDisplayCurrency(code: unknown): code is string {
  return typeof code === "string" && BY_CODE.has(code);
}

export function displayCurrencyInfo(code: string): CurrencyInfo {
  return BY_CODE.get(code) ?? BY_CODE.get(BASE_CURRENCY)!;
}

const EURO_REGIONS = ["AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK", "BG"];

const REGION_CURRENCY: Record<string, string> = {
  IN: "INR", US: "USD", GB: "GBP", AE: "AED", CA: "CAD", AU: "AUD", SG: "SGD",
  HK: "HKD", JP: "JPY", CH: "CHF", ZA: "ZAR", NZ: "NZD",
  ...Object.fromEntries(EURO_REGIONS.map((r) => [r, "EUR"])),
};

/**
 * A first guess from browser locales such as ["en-GB", "en"]. Only a region
 * says anything about money, so "en" alone suggests nothing.
 */
export function suggestCurrencyFromLocale(locales: readonly string[] | string | null | undefined): string | null {
  for (const tag of typeof locales === "string" ? [locales] : (locales ?? [])) {
    const region = tag.split(/[-_]/).slice(1).find((part) => /^[A-Za-z]{2}$/.test(part));
    const currency = region ? REGION_CURRENCY[region.toUpperCase()] : undefined;
    if (currency) return currency;
  }
  return null;
}

/** The saved choice wins; otherwise the locale's suggestion; otherwise INR. */
export function resolveDisplayCurrency(input: {
  saved?: string | null;
  /** True when the person picked it, as opposed to the column's default. */
  savedIsChosen?: boolean;
  locales?: readonly string[] | string | null;
}): string {
  if (input.savedIsChosen && isDisplayCurrency(input.saved)) return input.saved;
  // A non-INR value can only have come from a person: the default is INR.
  if (isDisplayCurrency(input.saved) && input.saved !== BASE_CURRENCY) return input.saved;
  return suggestCurrencyFromLocale(input.locales) ?? BASE_CURRENCY;
}

// ── Rates ──────────────────────────────────────────────────────────────────

export interface RateSnapshot {
  base: "INR";
  /**
   * "current": refreshed on schedule. "stale": the provider could not be
   * reached or has stopped updating, and the last good rates are shown.
   * "unavailable": no rate recent enough to show.
   */
  status: "current" | "stale" | "unavailable";
  /** When the provider published these rates (ISO), or null. */
  updatedAt: string | null;
  /** Units of the key currency per 1 INR, decimal strings. */
  rates: Record<string, string>;
  attribution: { label: string; url: string } | null;
}

export const NO_RATES: RateSnapshot = { base: "INR", status: "unavailable", updatedAt: null, rates: {}, attribution: null };

/** INR paise → major units of `currency`, as a fixed-scale decimal string. Null without a usable rate. */
export function convertInrPaise(paise: number, currency: string, snapshot: RateSnapshot | null | undefined): string | null {
  if (!Number.isFinite(paise) || !isDisplayCurrency(currency)) return null;
  const major = new D(Math.trunc(paise)).div(100);
  if (currency === BASE_CURRENCY) return major.toFixed(2);
  if (!snapshot || snapshot.status === "unavailable") return null;
  const raw = snapshot.rates[currency];
  if (!raw) return null;
  let rate: InstanceType<typeof D>;
  try {
    rate = new D(raw);
  } catch {
    return null;
  }
  if (!rate.isFinite() || rate.lte(0)) return null;
  return major.mul(rate).toFixed(displayCurrencyInfo(currency).decimals);
}

function money(major: number, currency: string, fraction: number): string {
  // en-IN groups rupees in lakhs; en-US tells the dollars apart (CA$, A$).
  return new Intl.NumberFormat(currency === BASE_CURRENCY ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: fraction,
    maximumFractionDigits: fraction,
  }).format(major);
}

/**
 * Roughly what an amount in another currency is in INR paise, for showing a
 * teacher who prices in that currency. Display only: booking converts with its
 * own rate on the server. Null without a usable rate.
 */
export function estimateInrPaise(major: number, currency: string, snapshot: RateSnapshot | null | undefined): number | null {
  if (!Number.isFinite(major)) return null;
  if (currency === BASE_CURRENCY) return new D(major).mul(100).toDecimalPlaces(0).toNumber();
  const perRupee = Number(snapshot?.status === "unavailable" ? NaN : snapshot?.rates[currency]);
  if (!Number.isFinite(perRupee) || perRupee <= 0) return null;
  return new D(major).div(snapshot!.rates[currency]!).mul(100).toDecimalPlaces(0).toNumber();
}

/** "₹1,000" or "₹1,000.50". */
export function formatInrPaise(paise: number): string {
  return money(paise / 100, BASE_CURRENCY, Math.trunc(paise) % 100 === 0 ? 0 : 2);
}

/** The estimate for an INR amount in another currency, e.g. "$10.79". Null for INR or without a rate. */
export function formatEstimate(paise: number, currency: string, snapshot: RateSnapshot | null | undefined): string | null {
  if (currency === BASE_CURRENCY) return null;
  const major = convertInrPaise(paise, currency, snapshot);
  if (major === null) return null;
  return money(Number(major), currency, displayCurrencyInfo(currency).decimals);
}
