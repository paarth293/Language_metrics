/**
 * Who is the customer, for pricing purposes. Only verified or payment-provider
 * country information is authoritative. Browser locale and IP geolocation are
 * suggestions to pre-fill a form — they never decide tax or currency.
 */
export type CountryAuthority = "VERIFIED" | "PROVIDER" | "SUGGESTED" | "UNKNOWN";

export interface CountrySignals {
  /** Billing country saved on the user's profile after the user confirmed it. */
  verifiedBillingCountry?: string | null;
  /** Country reported by the payment provider for the instrument actually used. */
  providerCountry?: string | null;
  ipCountry?: string | null;
  localeCountry?: string | null;
}

const ISO2 = /^[A-Z]{2}$/;
const clean = (v?: string | null) => {
  const up = v?.trim().toUpperCase();
  return up && ISO2.test(up) ? up : null;
};

export function resolveBillingCountry(signals: CountrySignals): { country: string | null; authority: CountryAuthority } {
  const verified = clean(signals.verifiedBillingCountry);
  if (verified) return { country: verified, authority: "VERIFIED" };
  const provider = clean(signals.providerCountry);
  if (provider) return { country: provider, authority: "PROVIDER" };
  const suggestion = clean(signals.ipCountry) ?? clean(signals.localeCountry);
  return suggestion ? { country: suggestion, authority: "SUGGESTED" } : { country: null, authority: "UNKNOWN" };
}

const EUROZONE = ["AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK"];

/** Default presentment currency per country; a customer may pick another supported one. */
export const DEFAULT_CURRENCY_BY_COUNTRY: Readonly<Record<string, string>> = {
  IN: "INR", US: "USD", GB: "GBP", CA: "CAD", AU: "AUD", AE: "AED", SG: "SGD",
  CH: "CHF", JP: "JPY", HK: "HKD", NZ: "NZD", ZA: "ZAR",
  ...Object.fromEntries(EUROZONE.map((c) => [c, "EUR"])),
};

export function defaultCurrencyFor(country: string): string | null {
  return DEFAULT_CURRENCY_BY_COUNTRY[country] ?? null;
}
