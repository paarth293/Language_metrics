/**
 * Exchange rates for the accounting base currency (INR) into a presentment
 * currency, with the guarantees the checkout needs:
 *
 *  - every rate used in a quote is persisted with its provider and timestamps
 *    (ExchangeRateStore), so a historical payment is never re-priced;
 *  - a rate is refreshed after `refreshAfterMs`;
 *  - if the provider is down the last stored rate may be used only while it is
 *    younger than `maxAgeMs`; beyond that the service throws instead of
 *    quietly pricing with a stale number (FxUnavailableError);
 *  - an optional markup (basis points) covers rate movement between quote and
 *    settlement; it is recorded on the snapshot, never hidden.
 *
 * Rates are `1 base = rate quote` as decimal strings.
 */
import { dec, D, type DecimalValue } from "./money";

export const ACCOUNTING_CURRENCY = "INR";

export interface FxRate {
  base: string;
  quote: string;
  /** Units of `quote` per 1 unit of `base`, decimal string. */
  rate: string;
  provider: string;
  /** Date/time the provider says the rate is for. */
  asOf: Date;
  /** When we fetched it. Staleness is judged on this, not on asOf (ECB skips weekends). */
  fetchedAt: Date;
  /** Store row id once persisted, so snapshots can reference the exact rate. */
  id?: string;
}

export interface FxProvider {
  readonly name: string;
  /** Currencies this provider can price against INR. */
  supports(quote: string): boolean;
  fetchRate(base: string, quote: string, signal?: AbortSignal): Promise<{ rate: string; asOf: Date }>;
}

export interface ExchangeRateStore {
  latest(base: string, quote: string): Promise<FxRate | null>;
  save(rate: Omit<FxRate, "id">): Promise<FxRate>;
}

export class FxUnavailableError extends Error {
  constructor(message: string, readonly code: "UNSUPPORTED_CURRENCY" | "PROVIDER_DOWN_NO_USABLE_RATE" | "INVALID_RATE") {
    super(message);
    this.name = "FxUnavailableError";
  }
}

export interface FxPolicy {
  /** Fetch a new rate once the stored one is older than this. */
  refreshAfterMs: number;
  /** Never price with a rate older than this, even if the provider is down. */
  maxAgeMs: number;
  /** Customer-side markup in basis points (100 = 1%). */
  markupBps: number;
}

export const DEFAULT_FX_POLICY: FxPolicy = {
  refreshAfterMs: 6 * 60 * 60_000,
  maxAgeMs: 24 * 60 * 60_000,
  markupBps: 0,
};

export interface ResolvedFx {
  rate: FxRate;
  /** Rate customers are quoted: provider rate with markup applied (decimal string). */
  customerRate: string;
  markupBps: number;
  /** True if the provider could not be reached and a stored rate inside maxAgeMs was used. */
  degraded: boolean;
}

export class FxRateService {
  private readonly inflight = new Map<string, Promise<FxRate>>();

  constructor(
    private readonly provider: FxProvider,
    private readonly store: ExchangeRateStore,
    private readonly policy: FxPolicy = DEFAULT_FX_POLICY,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async resolve(quote: string): Promise<ResolvedFx> {
    if (quote === ACCOUNTING_CURRENCY) {
      const at = this.now();
      return { rate: { base: ACCOUNTING_CURRENCY, quote, rate: "1", provider: "identity", asOf: at, fetchedAt: at }, customerRate: "1", markupBps: 0, degraded: false };
    }
    if (!this.provider.supports(quote)) {
      throw new FxUnavailableError(`No exchange-rate source for ${quote}`, "UNSUPPORTED_CURRENCY");
    }
    const stored = await this.store.latest(ACCOUNTING_CURRENCY, quote);
    const age = stored ? this.now().getTime() - stored.fetchedAt.getTime() : Infinity;
    if (stored && age <= this.policy.refreshAfterMs) return this.finish(stored, false);

    try {
      return this.finish(await this.refresh(quote), false);
    } catch (error) {
      if (stored && age <= this.policy.maxAgeMs) return this.finish(stored, true);
      if (error instanceof FxUnavailableError) throw error;
      throw new FxUnavailableError(`Exchange rate for ${quote} is unavailable and no recent rate is stored`, "PROVIDER_DOWN_NO_USABLE_RATE");
    }
  }

  /** Concurrent callers share one provider request per currency. */
  private refresh(quote: string): Promise<FxRate> {
    const existing = this.inflight.get(quote);
    if (existing) return existing;
    const run = (async () => {
      const fetched = await this.provider.fetchRate(ACCOUNTING_CURRENCY, quote, AbortSignal.timeout(5_000));
      const parsed = new D(fetched.rate);
      if (!parsed.isFinite() || parsed.lte(0)) throw new FxUnavailableError(`Provider returned an invalid rate for ${quote}`, "INVALID_RATE");
      return this.store.save({ base: ACCOUNTING_CURRENCY, quote, rate: parsed.toString(), provider: this.provider.name, asOf: fetched.asOf, fetchedAt: this.now() });
    })().finally(() => this.inflight.delete(quote));
    this.inflight.set(quote, run);
    return run;
  }

  private finish(rate: FxRate, degraded: boolean): ResolvedFx {
    const markup = dec(this.policy.markupBps);
    // Customer pays slightly more quote-currency per INR when a markup applies.
    const customerRate: DecimalValue = dec(rate.rate).mul(new D(1).plus(markup.div(10_000)));
    return { rate, customerRate: customerRate.toString(), markupBps: this.policy.markupBps, degraded };
  }
}

/** Frankfurter (ECB reference rates). Covers the ECB list only: no AED. */
export function frankfurterProvider(fetchImpl: typeof fetch = fetch, baseUrl = "https://api.frankfurter.dev/v1"): FxProvider {
  // Mirrors @repo/currency's CURRENCIES minus INR; AED/SAR etc. need another provider.
  const ECB = new Set(["USD", "EUR", "GBP", "CAD", "AUD", "SGD", "HKD", "JPY", "CHF", "ZAR", "NZD"]);
  return {
    name: "frankfurter",
    supports: (quote) => ECB.has(quote),
    async fetchRate(base, quote, signal) {
      const res = await fetchImpl(`${baseUrl}/latest?base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(quote)}`, { signal });
      if (!res.ok) throw new Error(`Frankfurter HTTP ${res.status}`);
      // Read as text and pull the digits out so the rate never becomes a binary float.
      const text = await res.text();
      const match = new RegExp(`"${quote}"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)`).exec(text);
      const date = /"date"\s*:\s*"(\d{4}-\d{2}-\d{2})"/.exec(text)?.[1];
      if (!match?.[1] || !date) throw new Error(`Frankfurter returned no ${base}->${quote} rate`);
      return { rate: match[1], asOf: new Date(`${date}T00:00:00Z`) };
    },
  };
}
