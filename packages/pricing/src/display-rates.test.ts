import { describe, expect, it, vi } from "vitest";
import { createDisplayRateService, displayRateConfigFromEnv, exchangeRateApiProvider, type RateCache } from "./display-rates";

const HOUR = 3_600_000;
const PUBLISHED = Date.parse("2026-12-10T00:02:32Z");

const body = (published = PUBLISHED, usd = "0.010794") =>
  `{"result":"success","time_last_update_unix":${published / 1000},"base_code":"INR","rates":{"INR":1,"USD":${usd},"GBP":0.008289,"EUR":0.009936,"AED":0.039644,"CAD":0.015425,"AUD":0.016372,"SGD":0.013971,"HKD":0.084,"JPY":1.7,"CHF":0.0093,"ZAR":0.19,"NZD":0.0188}}`;

const ok = (text = body()) => vi.fn(async () => new Response(text, { status: 200 }));
const down = () => vi.fn(async () => new Response("nope", { status: 503 }));

function memoryCache(): RateCache & { data: Map<string, string>; ttls: number[] } {
  const data = new Map<string, string>();
  const ttls: number[] = [];
  return {
    data,
    ttls,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v, ttl) => {
      data.set(k, v);
      ttls.push(ttl);
    },
  };
}

const config = displayRateConfigFromEnv({});

describe("display exchange rates", () => {
  it("fetches once for every currency, AED included, and reports when they were published", async () => {
    const fetchImpl = ok();
    const service = createDisplayRateService({ config, cache: memoryCache(), fetchImpl, now: () => new Date(PUBLISHED + HOUR) });
    const snap = await service.snapshot();
    expect(snap.status).toBe("current");
    expect(snap.updatedAt).toBe(new Date(PUBLISHED).toISOString());
    expect(snap.rates).toMatchObject({ USD: "0.010794", GBP: "0.008289", EUR: "0.009936", AED: "0.039644" });
    expect(snap.attribution?.url).toBe("https://www.exchangerate-api.com");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("serves repeat requests from the cache until the refresh interval passes", async () => {
    let now = PUBLISHED + HOUR;
    const fetchImpl = ok();
    const service = createDisplayRateService({ config, cache: memoryCache(), fetchImpl, now: () => new Date(now) });
    await service.snapshot();
    now += 5 * HOUR;
    await service.snapshot();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    now += 2 * HOUR; // past the 6-hour refresh
    await service.snapshot();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("shares rates between server instances through the cache, kept as long as they are usable", async () => {
    const cache = memoryCache();
    const now = () => new Date(PUBLISHED + HOUR);
    await createDisplayRateService({ config, cache, fetchImpl: ok(), now }).snapshot();
    const second = down();
    const snap = await createDisplayRateService({ config, cache, fetchImpl: second, now }).snapshot();
    expect(snap.rates.USD).toBe("0.010794");
    expect(second).not.toHaveBeenCalled();
    expect(cache.ttls[0]).toBe(72 * 3600);
  });

  it("falls back to the last good rate when the provider fails, and says it is stale", async () => {
    let now = PUBLISHED + HOUR;
    const fetchImpl = vi.fn(async () => new Response(body(), { status: 200 }));
    const service = createDisplayRateService({ config, cache: memoryCache(), fetchImpl, now: () => new Date(now) });
    await service.snapshot();
    fetchImpl.mockImplementation(async () => new Response("nope", { status: 503 }));
    now += 10 * HOUR;
    const snap = await service.snapshot();
    expect(snap.status).toBe("stale");
    expect(snap.rates.USD).toBe("0.010794");
  });

  it("shows no rate at all once the last good one is too old", async () => {
    let now = PUBLISHED + HOUR;
    const fetchImpl = vi.fn(async () => new Response(body(), { status: 200 }));
    const service = createDisplayRateService({ config, cache: memoryCache(), fetchImpl, now: () => new Date(now) });
    await service.snapshot();
    fetchImpl.mockImplementation(async () => new Response("nope", { status: 503 }));
    now += 80 * HOUR;
    const snap = await service.snapshot();
    expect(snap).toMatchObject({ status: "unavailable", rates: {}, updatedAt: null });
  });

  it("marks rates stale when the provider has stopped publishing new ones", async () => {
    const service = createDisplayRateService({ config, cache: memoryCache(), fetchImpl: ok(), now: () => new Date(PUBLISHED + 50 * HOUR) });
    expect((await service.snapshot()).status).toBe("stale");
  });

  it("answers, without throwing, when the provider is down and nothing is stored", async () => {
    const fetchImpl = down();
    const service = createDisplayRateService({ config, cache: memoryCache(), fetchImpl });
    expect((await service.snapshot()).status).toBe("unavailable");
    expect((await service.snapshot()).status).toBe("unavailable");
    // The second call did not wait on the provider again.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("works when Redis is broken", async () => {
    const broken: RateCache = {
      get: async () => {
        throw new Error("ECONNREFUSED");
      },
      set: async () => {
        throw new Error("ECONNREFUSED");
      },
    };
    const snap = await createDisplayRateService({ config, cache: broken, fetchImpl: ok(), now: () => new Date(PUBLISHED + HOUR) }).snapshot();
    expect(snap.rates.USD).toBe("0.010794");
  });

  it("does not hang when Redis never answers", async () => {
    const hung: RateCache = { get: () => new Promise(() => {}), set: () => new Promise(() => {}) };
    const snap = await createDisplayRateService({ config, cache: hung, fetchImpl: ok(), now: () => new Date(PUBLISHED + HOUR) }).snapshot();
    expect(snap.status).toBe("current");
  });

  it("can be switched off", async () => {
    const fetchImpl = ok();
    const service = createDisplayRateService({ config: displayRateConfigFromEnv({ FX_PROVIDER: "off" }), cache: null, fetchImpl });
    expect((await service.snapshot()).status).toBe("unavailable");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps an API key out of error messages", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("request to https://v6.exchangerate-api.com/v6/sk-secret-123/latest/INR failed");
    });
    const provider = exchangeRateApiProvider({ apiKey: "sk-secret-123", fetchImpl });
    await expect(provider.fetchRate("INR", "USD")).rejects.toThrow(/\*\*\*/);
    await expect(provider.fetchRate("INR", "USD")).rejects.not.toThrow(/sk-secret-123/);
  });

  it("reads the keyed response, which names the rates differently", async () => {
    const keyed = `{"result":"success","time_last_update_unix":${PUBLISHED / 1000},"base_code":"INR","conversion_rates":{"INR":1,"USD":0.0108}}`;
    const fetchImpl = ok(keyed);
    const provider = exchangeRateApiProvider({ apiKey: "k", fetchImpl });
    expect((await provider.fetchRate("INR", "USD")).rate).toBe("0.0108");
    expect(fetchImpl).toHaveBeenCalledWith("https://v6.exchangerate-api.com/v6/k/latest/INR", expect.anything());
  });
});
