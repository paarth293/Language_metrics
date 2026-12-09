import { describe, expect, it, vi } from "vitest";
import { FxRateService, FxUnavailableError, frankfurterProvider, type ExchangeRateStore, type FxProvider, type FxRate } from "./fx";

function memoryStore(seed?: FxRate): ExchangeRateStore & { rows: FxRate[] } {
  const rows: FxRate[] = seed ? [seed] : [];
  return {
    rows,
    latest: async (base, quote) => [...rows].reverse().find((r) => r.base === base && r.quote === quote) ?? null,
    save: async (r) => { const row = { ...r, id: `r${rows.length + 1}` }; rows.push(row); return row; },
  };
}
const H = 60 * 60_000;
const provider = (impl: FxProvider["fetchRate"]): FxProvider => ({ name: "test", supports: (q) => q !== "AED", fetchRate: impl });
const policy = { refreshAfterMs: 6 * H, maxAgeMs: 24 * H, markupBps: 0 };

describe("FxRateService", () => {
  it("INR needs no provider", async () => {
    const fx = new FxRateService(provider(vi.fn()), memoryStore());
    expect((await fx.resolve("INR")).customerRate).toBe("1");
  });
  it("fetches, persists and reuses a fresh rate without a second call", async () => {
    const fetchRate = vi.fn(async () => ({ rate: "0.0117", asOf: new Date("2026-12-08") }));
    const store = memoryStore();
    const fx = new FxRateService(provider(fetchRate), store, policy);
    const a = await fx.resolve("USD");
    await fx.resolve("USD");
    expect(fetchRate).toHaveBeenCalledTimes(1);
    expect(a.rate.id).toBe("r1");
    expect(store.rows).toHaveLength(1);
  });
  it("shares one request between concurrent callers", async () => {
    const fetchRate = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); return { rate: "0.0117", asOf: new Date() }; });
    const fx = new FxRateService(provider(fetchRate), memoryStore(), policy);
    await Promise.all([fx.resolve("USD"), fx.resolve("USD"), fx.resolve("USD")]);
    expect(fetchRate).toHaveBeenCalledTimes(1);
  });
  it("uses a stored rate inside maxAge when the provider is down, flagged degraded", async () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const stored: FxRate = { base: "INR", quote: "USD", rate: "0.0118", provider: "test", asOf: now, fetchedAt: new Date(now.getTime() - 10 * H), id: "old" };
    const fx = new FxRateService(provider(async () => { throw new Error("down"); }), memoryStore(stored), policy, () => now);
    const res = await fx.resolve("USD");
    expect(res.degraded).toBe(true);
    expect(res.rate.id).toBe("old");
  });
  it("refuses a stale rate beyond maxAge when the provider is down", async () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const stored: FxRate = { base: "INR", quote: "USD", rate: "0.0118", provider: "test", asOf: now, fetchedAt: new Date(now.getTime() - 30 * H) };
    const fx = new FxRateService(provider(async () => { throw new Error("down"); }), memoryStore(stored), policy, () => now);
    await expect(fx.resolve("USD")).rejects.toMatchObject({ code: "PROVIDER_DOWN_NO_USABLE_RATE" });
  });
  it("refuses when the provider is down and nothing is stored", async () => {
    const fx = new FxRateService(provider(async () => { throw new Error("down"); }), memoryStore(), policy);
    await expect(fx.resolve("USD")).rejects.toBeInstanceOf(FxUnavailableError);
  });
  it("rejects invalid provider rates", async () => {
    const fx = new FxRateService(provider(async () => ({ rate: "0", asOf: new Date() })), memoryStore(), policy);
    await expect(fx.resolve("USD")).rejects.toMatchObject({ code: "INVALID_RATE" });
  });
  it("reports unsupported currency", async () => {
    const fx = new FxRateService(provider(vi.fn()), memoryStore(), policy);
    await expect(fx.resolve("AED")).rejects.toMatchObject({ code: "UNSUPPORTED_CURRENCY" });
  });
  it("applies and records a markup", async () => {
    const fx = new FxRateService(provider(async () => ({ rate: "0.0100", asOf: new Date() })), memoryStore(), { ...policy, markupBps: 200 });
    const res = await fx.resolve("USD");
    expect(res.customerRate).toBe("0.0102");
    expect(res.markupBps).toBe(200);
    expect(res.rate.rate).toBe("0.01");
  });
});

describe("frankfurterProvider", () => {
  it("parses the rate as text without float conversion", async () => {
    const body = '{"amount":1.0,"base":"INR","date":"2026-12-05","rates":{"USD":0.011834}}';
    const p = frankfurterProvider((async () => new Response(body)) as typeof fetch);
    expect(await p.fetchRate("INR", "USD")).toEqual({ rate: "0.011834", asOf: new Date("2026-12-05T00:00:00Z") });
  });
  it("throws on HTTP errors and does not support AED", async () => {
    const p = frankfurterProvider((async () => new Response("x", { status: 503 })) as typeof fetch);
    await expect(p.fetchRate("INR", "USD")).rejects.toThrow(/503/);
    expect(p.supports("AED")).toBe(false);
  });
});
