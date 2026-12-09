import { describe, expect, it } from "vitest";
import { FxRateService, type ExchangeRateStore, type FxProvider, type FxRate } from "./fx";
import { resolveBillingCountry } from "./context";
import { hashSnapshot, quoteCoinPurchase, type QuoteDeps } from "./quote";
import { selectGateway, type GatewayCapability } from "./routing";
import type { TaxConfig } from "./tax";

const RATES: Record<string, string> = { USD: "0.0117", GBP: "0.0093", EUR: "0.0108", AED: "0.043" };
const NOW = new Date("2026-12-08T10:00:00Z");

function fxService(opts: { down?: boolean; seed?: FxRate } = {}) {
  const rows: FxRate[] = opts.seed ? [opts.seed] : [];
  const store: ExchangeRateStore = {
    latest: async (b, q) => [...rows].reverse().find((r) => r.base === b && r.quote === q) ?? null,
    save: async (r) => { const row = { ...r, id: `rate-${rows.length + 1}` }; rows.push(row); return row; },
  };
  const provider: FxProvider = {
    name: "test", supports: (q) => q in RATES && q !== "AED",
    fetchRate: async (_b, q) => { if (opts.down) throw new Error("down"); return { rate: RATES[q]!, asOf: NOW }; },
  };
  return new FxRateService(provider, store, { refreshAfterMs: 6 * 3600_000, maxAgeMs: 24 * 3600_000, markupBps: 0 }, () => NOW);
}

const taxConfig: TaxConfig = {
  india: { gstRatePct: "18", sellerState: "Karnataka", sacCode: "999293", pricesTaxInclusive: true },
  export: { treatment: "ZERO_RATED_LUT", lutReference: "LUT-TEST" },
  destinations: {
    US: { mode: "NO_COLLECTION_ACKNOWLEDGED", acknowledgedBy: "adviser" },
    GB: { mode: "COLLECT", taxType: "VAT", ratePct: "20", registrationId: "GB-TEST" },
    DE: { mode: "NO_COLLECTION_ACKNOWLEDGED", acknowledgedBy: "adviser" },
    AE: { mode: "NO_COLLECTION_ACKNOWLEDGED", acknowledgedBy: "adviser" },
  },
};
const gateways: GatewayCapability[] = [
  { id: "cashfree", enabled: true, currencies: ["INR"], countries: ["IN"] },
  { id: "stripe", enabled: true, currencies: ["USD", "GBP", "EUR", "AED"], countries: "*" },
];
const deps = (over: Partial<QuoteDeps> = {}): QuoteDeps => ({ fx: fxService(), taxConfig, gateways, now: () => NOW, ...over });
const req = (country: string, extra = {}) => ({ coins: 100, billingCountry: country, billingCountryAuthority: "VERIFIED" as const, ...extra });

async function ok(r: ReturnType<typeof quoteCoinPurchase>) {
  const res = await r;
  if (!res.ok) throw new Error(`blocked: ${res.code} ${res.message}`);
  return res.quote.snapshot;
}

describe("quoteCoinPurchase", () => {
  it("Indian student, 100 coins: ₹100 inclusive of GST, existing INR flow", async () => {
    const s = await ok(quoteCoinPurchase(req("IN", { billingState: "Karnataka" }), deps()));
    expect(s).toMatchObject({ coins: 100, currency: "INR", baseAmountInr: "100", totalAmount: "100", totalMinor: 10000, gatewayAmount: "100.00", gateway: "cashfree" });
    expect(s.tax.treatment).toBe("INDIA_GST_INTRA_STATE");
    expect(s.fx.rate).toBe("1");
  });
  it("US student: same 100 coins, USD amount from the recorded rate, no Indian GST", async () => {
    const s = await ok(quoteCoinPurchase(req("US"), deps()));
    expect(s.coins).toBe(100);
    expect(s).toMatchObject({ currency: "USD", baseAmountInr: "100", quotedAmount: "1.17", totalAmount: "1.17", totalMinor: 117, gatewayAmount: "1.17", gateway: "stripe" });
    expect(s.fx).toMatchObject({ rate: "0.0117", rateId: "rate-1", provider: "test" });
    expect(s.tax.taxAmount).toBe("0");
    expect(s.tax.requiresProfessionalVerification).toBe(true);
  });
  it("UK student: VAT collected on top when configured", async () => {
    const s = await ok(quoteCoinPurchase(req("GB"), deps()));
    expect(s).toMatchObject({ currency: "GBP", quotedAmount: "0.93", totalAmount: "1.12", coins: 100 });
    expect(s.tax.components[0]).toMatchObject({ type: "VAT", ratePct: "20", amount: "0.19" });
  });
  it("European student pays in EUR", async () => {
    expect(await ok(quoteCoinPurchase(req("DE"), deps()))).toMatchObject({ currency: "EUR", quotedAmount: "1.08", coins: 100 });
  });
  it("manual currency selection is honoured when supported, rejected otherwise", async () => {
    expect(await ok(quoteCoinPurchase(req("DE", { requestedCurrency: "USD" }), deps()))).toMatchObject({ currency: "USD", coins: 100 });
    expect(await quoteCoinPurchase(req("DE", { requestedCurrency: "XYZ" }), deps())).toMatchObject({ ok: false, code: "UNSUPPORTED_CURRENCY" });
  });
  it("Indian customers cannot be moved off INR by a requested currency", async () => {
    expect(await ok(quoteCoinPurchase(req("IN", { billingState: "Goa", requestedCurrency: "USD" }), deps()))).toMatchObject({ currency: "INR" });
  });
  it("a currency with no capable gateway is refused", async () => {
    const onlyCashfree = deps({ gateways: [gateways[0]!] });
    expect(await quoteCoinPurchase(req("US"), onlyCashfree)).toMatchObject({ ok: false, code: "NO_GATEWAY_FOR_CURRENCY" });
  });
  it("AED is not yet a supported currency (no ECB rate, not in @repo/currency): refused, not guessed", async () => {
    expect(await quoteCoinPurchase(req("AE"), deps())).toMatchObject({ ok: false, code: "UNSUPPORTED_CURRENCY" });
  });
  it("provider down with no recent stored rate: refused", async () => {
    expect(await quoteCoinPurchase(req("US"), deps({ fx: fxService({ down: true }) }))).toMatchObject({ ok: false, code: "FX_UNAVAILABLE" });
  });
  it("stale stored rate beyond the limit: refused; inside the limit: used and flagged", async () => {
    const seed = (hoursOld: number): FxRate => ({ base: "INR", quote: "USD", rate: "0.0120", provider: "test", asOf: NOW, fetchedAt: new Date(NOW.getTime() - hoursOld * 3600_000), id: "seed" });
    expect(await quoteCoinPurchase(req("US"), deps({ fx: fxService({ down: true, seed: seed(30) }) }))).toMatchObject({ ok: false, code: "FX_UNAVAILABLE" });
    const s = await ok(quoteCoinPurchase(req("US"), deps({ fx: fxService({ down: true, seed: seed(10) }) })));
    expect(s.fx).toMatchObject({ degraded: true, rateId: "seed", rate: "0.0120" });
    expect(s.quotedAmount).toBe("1.2");
  });
  it("unverified country (IP/locale only) cannot be priced", async () => {
    const { country, authority } = resolveBillingCountry({ ipCountry: "US", localeCountry: "US" });
    expect(authority).toBe("SUGGESTED");
    expect(await quoteCoinPurchase({ coins: 100, billingCountry: country, billingCountryAuthority: authority }, deps())).toMatchObject({ ok: false, code: "BILLING_COUNTRY_UNVERIFIED" });
  });
  it("tax block propagates (country with no tax decision)", async () => {
    expect(await quoteCoinPurchase(req("CA", { requestedCurrency: "USD" }), deps())).toMatchObject({ ok: false, code: "TAX_BLOCKED", detail: "DESTINATION_TAX_NOT_CONFIGURED" });
  });
  it("coin quantity is validated", async () => {
    for (const coins of [0, -5, 1.5, 100_001, Number.NaN]) {
      expect(await quoteCoinPurchase({ ...req("IN", { billingState: "Goa" }), coins }, deps())).toMatchObject({ ok: false, code: "INVALID_COINS" });
    }
  });
  it("snapshot hash is stable and changes when anything is tampered with", async () => {
    const a = await quoteCoinPurchase(req("US"), deps());
    const b = await quoteCoinPurchase(req("US"), deps());
    if (!a.ok || !b.ok) throw new Error("expected ok");
    expect(a.quote.hash).toBe(b.quote.hash);
    expect(hashSnapshot({ ...a.quote.snapshot, totalMinor: 1 })).not.toBe(a.quote.hash);
  });
  it("the same coins price identically across currencies", async () => {
    const coins = await Promise.all(["US", "GB", "DE"].map(async (c) => (await ok(quoteCoinPurchase(req(c), deps()))).coins));
    expect(new Set(coins)).toEqual(new Set([100]));
  });
});

describe("resolveBillingCountry / selectGateway", () => {
  it("verified beats provider beats suggestions", () => {
    expect(resolveBillingCountry({ verifiedBillingCountry: "gb", providerCountry: "US", ipCountry: "IN" })).toEqual({ country: "GB", authority: "VERIFIED" });
    expect(resolveBillingCountry({ providerCountry: "US", ipCountry: "IN" })).toEqual({ country: "US", authority: "PROVIDER" });
    expect(resolveBillingCountry({ ipCountry: "bad!" })).toEqual({ country: null, authority: "UNKNOWN" });
  });
  it("never routes a disabled or non-matching gateway", () => {
    expect(selectGateway("USD", "US", [{ id: "stripe", enabled: false, currencies: ["USD"], countries: "*" }])).toEqual({ ok: false, reason: "NO_GATEWAY_FOR_CURRENCY" });
    expect(selectGateway("INR", "US", gateways)).toEqual({ ok: false, reason: "NO_GATEWAY_FOR_CURRENCY" });
    expect(selectGateway("INR", "IN", gateways)).toEqual({ ok: true, gateway: "cashfree" });
  });
});
