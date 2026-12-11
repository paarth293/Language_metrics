/**
 * Exchange rates for SHOWING prices (never for charging them).
 *
 * Built on {@link FxRateService}, which already refreshes on a schedule, keeps
 * the last good rate, refuses a rate past its maximum age and shares one
 * in-flight request between callers. This file adds a provider that covers
 * every display currency (the ECB list has no AED), a store backed by Redis
 * with an in-memory fallback, and the snapshot the browser receives.
 */
import { DISPLAY_CURRENCIES, NO_RATES, type RateSnapshot } from "@repo/localization";
import { ACCOUNTING_CURRENCY, FxRateService, type ExchangeRateStore, type FxProvider, type FxRate } from "./fx";

/** The two Redis operations needed. A failing or absent cache is fine. */
export interface RateCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export interface DisplayRateConfig {
  /** "exchange-rate-api" (default) or "off". */
  provider: string;
  /** Optional ExchangeRate-API key. Without one the keyless endpoint is used. */
  apiKey?: string;
  baseUrl?: string;
  refreshAfterMs: number;
  maxAgeMs: number;
}

const HOUR = 3_600_000;
/** The provider publishes daily; older than this means it has stopped updating. */
const PUBLISHED_STALE_AFTER_MS = 48 * HOUR;
/** After a failed fetch, answer from the cache for this long instead of waiting on the provider again. */
const RETRY_COOLDOWN_MS = 60_000;
const CACHE_TIMEOUT_MS = 300;

export function displayRateConfigFromEnv(env: Record<string, string | undefined>): DisplayRateConfig {
  const positive = (raw: string | undefined, fallback: number) => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    provider: env.FX_PROVIDER?.trim() || "exchange-rate-api",
    apiKey: env.EXCHANGE_RATE_API_KEY?.trim() || undefined,
    baseUrl: env.FX_API_BASE_URL?.trim() || undefined,
    refreshAfterMs: positive(env.FX_REFRESH_MINUTES, 360) * 60_000,
    maxAgeMs: positive(env.FX_MAX_AGE_HOURS, 72) * HOUR,
  };
}

/**
 * ExchangeRate-API. One request returns every currency, so the table is
 * fetched once and shared by the per-currency calls.
 */
export function exchangeRateApiProvider(
  options: { apiKey?: string; baseUrl?: string; fetchImpl?: typeof fetch; now?: () => number } = {}
): FxProvider {
  const { apiKey, fetchImpl = fetch, now = Date.now } = options;
  const base = options.baseUrl ?? (apiKey ? "https://v6.exchangerate-api.com/v6" : "https://open.er-api.com/v6");
  const url = apiKey ? `${base}/${encodeURIComponent(apiKey)}/latest/${ACCOUNTING_CURRENCY}` : `${base}/latest/${ACCOUNTING_CURRENCY}`;
  const wanted = new Set(DISPLAY_CURRENCIES.map((c) => c.code).filter((c) => c !== ACCOUNTING_CURRENCY));

  let table: { at: number; body: Promise<string> } | null = null;
  let failedAt: number | null = null;

  const load = (signal?: AbortSignal) => {
    if (failedAt !== null && now() - failedAt < RETRY_COOLDOWN_MS) {
      return Promise.reject(new Error("Exchange-rate provider failed recently"));
    }
    if (table && now() - table.at < RETRY_COOLDOWN_MS) return table.body;
    const body = (async () => {
      const res = await fetchImpl(url, { signal });
      if (!res.ok) throw new Error(`Exchange-rate provider HTTP ${res.status}`);
      const text = await res.text();
      if (!/"result"\s*:\s*"success"/.test(text)) throw new Error("Exchange-rate provider reported an error");
      failedAt = null;
      return text;
    })().catch((error: unknown) => {
      failedAt = now();
      table = null;
      // Never let the request URL (which may hold the key) reach a log.
      throw new Error(error instanceof Error && apiKey ? error.message.split(apiKey).join("***") : String(error instanceof Error ? error.message : error));
    });
    table = { at: now(), body };
    return body;
  };

  return {
    name: "exchange-rate-api",
    supports: (quote) => wanted.has(quote),
    async fetchRate(_base, quote, signal) {
      const text = await load(signal);
      // Read the digits from the text so a rate never passes through a binary float.
      const rate = new RegExp(`"${quote}"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)`).exec(text)?.[1];
      const published = /"time_last_update_unix"\s*:\s*(\d+)/.exec(text)?.[1];
      if (!rate || !published) throw new Error(`Exchange-rate provider returned no ${quote} rate`);
      return { rate, asOf: new Date(Number(published) * 1000) };
    },
  };
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Rate cache timeout")), CACHE_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Latest rate per currency, in memory and in the shared cache. The cache entry
 * lives as long as a rate may be used, so it doubles as the last-good fallback
 * for a new server instance.
 */
export function cachedRateStore(cache: RateCache | null, ttlMs: number): ExchangeRateStore {
  const memory = new Map<string, FxRate>();
  const keyOf = (base: string, quote: string) => `fx:display:v1:${base}:${quote}`;

  return {
    async latest(base, quote) {
      const key = keyOf(base, quote);
      const local = memory.get(key) ?? null;
      if (!cache) return local;
      try {
        const raw = await withTimeout(cache.get(key));
        if (!raw) return local;
        const p = JSON.parse(raw) as { rate: string; provider: string; asOf: string; fetchedAt: string };
        const shared: FxRate = { base, quote, rate: p.rate, provider: p.provider, asOf: new Date(p.asOf), fetchedAt: new Date(p.fetchedAt) };
        if (typeof shared.rate !== "string" || Number.isNaN(shared.fetchedAt.getTime())) return local;
        return local && local.fetchedAt >= shared.fetchedAt ? local : shared;
      } catch {
        return local;
      }
    },
    async save(rate) {
      const key = keyOf(rate.base, rate.quote);
      memory.set(key, rate);
      if (cache) {
        const value = JSON.stringify({ rate: rate.rate, provider: rate.provider, asOf: rate.asOf.toISOString(), fetchedAt: rate.fetchedAt.toISOString() });
        await withTimeout(cache.set(key, value, Math.ceil(ttlMs / 1000))).catch(() => {});
      }
      return rate;
    },
  };
}

export interface DisplayRateService {
  /** Never throws: with nothing usable it returns an "unavailable" snapshot. */
  snapshot(): Promise<RateSnapshot>;
}

export function createDisplayRateService(options: {
  config: DisplayRateConfig;
  cache: RateCache | null;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): DisplayRateService {
  const { config, cache, fetchImpl, now = () => new Date() } = options;
  if (config.provider === "off") return { snapshot: async () => NO_RATES };

  const provider = exchangeRateApiProvider({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    fetchImpl,
    now: () => now().getTime(),
  });
  const fx = new FxRateService(
    provider,
    cachedRateStore(cache, config.maxAgeMs),
    // No markup: what is shown is the provider's own rate.
    { refreshAfterMs: config.refreshAfterMs, maxAgeMs: config.maxAgeMs, markupBps: 0 },
    now
  );
  const quotes = DISPLAY_CURRENCIES.map((c) => c.code).filter((c) => c !== ACCOUNTING_CURRENCY);

  return {
    async snapshot() {
      const results = await Promise.allSettled(quotes.map((q) => fx.resolve(q)));
      const rates: Record<string, string> = {};
      let degraded = false;
      let oldest: number | null = null;
      results.forEach((r, i) => {
        if (r.status !== "fulfilled") return;
        rates[quotes[i]!] = r.value.customerRate;
        degraded ||= r.value.degraded;
        const published = r.value.rate.asOf.getTime();
        oldest = oldest === null ? published : Math.min(oldest, published);
      });
      if (oldest === null) return NO_RATES;
      const stale = degraded || now().getTime() - oldest > PUBLISHED_STALE_AFTER_MS;
      return {
        base: "INR",
        status: stale ? "stale" : "current",
        updatedAt: new Date(oldest).toISOString(),
        rates,
        attribution: { label: "Rates By Exchange Rate API", url: "https://www.exchangerate-api.com" },
      };
    },
  };
}
