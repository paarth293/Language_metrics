import { describe, it, expect, vi, beforeEach } from "vitest";
import { deleteCacheKey, withCache } from "./api-cache";
import { getRedisClient } from "./redis-client";

// Mock redis-client
const mockRedisData = new Map<string, string>();
const mockRedis = {
  get: vi.fn(async (key: string) => mockRedisData.get(key) ?? null),
  set: vi.fn(async (key: string, val: string) => {
    mockRedisData.set(key, val);
    return "OK";
  }),
  del: vi.fn(async (key: string) => (mockRedisData.delete(key) ? 1 : 0)),
  scanStream: vi.fn(() => ({
    on: vi.fn(),
  })),
  pipeline: vi.fn(() => ({
    del: vi.fn(),
    exec: vi.fn(),
  })),
};

vi.mock("./redis-client", () => ({
  getRedisClient: vi.fn(() => mockRedis),
}));

describe("api-cache Redis cache-aside", () => {
  beforeEach(() => {
    mockRedisData.clear();
    vi.clearAllMocks();
  });

  it("computes fresh response on cache MISS and returns X-Cache: MISS", async () => {
    let computeCount = 0;
    const fn = async () => {
      computeCount++;
      return new Response(JSON.stringify({ teachers: ["Alice"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const res = await withCache("discover:test1", 60_000, fn);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(computeCount).toBe(1);

    const body = await res.json();
    expect(body).toEqual({ teachers: ["Alice"] });
  });

  it("serves from cache on repeated equivalent request and returns X-Cache: HIT without re-evaluating", async () => {
    let computeCount = 0;
    const fn = async () => {
      computeCount++;
      return new Response(JSON.stringify({ teachers: ["Bob"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    // First request: MISS
    const res1 = await withCache("discover:test2", 60_000, fn);
    expect(res1.headers.get("X-Cache")).toBe("MISS");
    expect(computeCount).toBe(1);

    // Second request: HIT
    const res2 = await withCache("discover:test2", 60_000, fn);
    expect(res2.headers.get("X-Cache")).toBe("HIT");
    expect(computeCount).toBe(1); // Not called again!

    const body = await res2.json();
    expect(body).toEqual({ teachers: ["Bob"] });
  });

  it("maintains separate cache entries for different queries/currencies", async () => {
    const fnINR = async () => new Response(JSON.stringify({ currency: "INR" }), { status: 200 });
    const fnUSD = async () => new Response(JSON.stringify({ currency: "USD" }), { status: 200 });

    const resINR = await withCache("discover:lang=es:cur=INR", 60_000, fnINR);
    const resUSD = await withCache("discover:lang=es:cur=USD", 60_000, fnUSD);

    expect(await resINR.json()).toEqual({ currency: "INR" });
    expect(await resUSD.json()).toEqual({ currency: "USD" });
  });

  it("falls back gracefully to memory cache when Redis throws or times out", async () => {
    const brokenRedis = {
      get: vi.fn().mockRejectedValue(new Error("Connection lost")),
      set: vi.fn().mockRejectedValue(new Error("Connection lost")),
    } as unknown as ReturnType<typeof getRedisClient>;
    // Redis stays down for both requests; memory is only a fallback for that case.
    vi.mocked(getRedisClient).mockReturnValueOnce(brokenRedis).mockReturnValueOnce(brokenRedis);

    let computeCount = 0;
    const fn = async () => {
      computeCount++;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    // Should not throw!
    const res1 = await withCache("discover:fallback", 60_000, fn);
    expect(res1.status).toBe(200);
    expect(computeCount).toBe(1);

    // Subsequent request serves from memory fallback
    const res2 = await withCache("discover:fallback", 60_000, fn);
    expect(res2.status).toBe(200);
    expect(res2.headers.get("X-Cache")).toBe("HIT");
    expect(computeCount).toBe(1);
  });

  it("does not serve a stale in-memory copy once Redis answers with a miss", async () => {
    let value = "old";
    const fn = async () => new Response(JSON.stringify({ value }), { status: 200 });

    await withCache("auth:me:v1:stale-check", 60_000, fn);
    // Another instance invalidated the entry in Redis; this instance still holds its memory copy.
    mockRedisData.clear();
    value = "new";

    const res = await withCache("auth:me:v1:stale-check", 60_000, fn);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(await res.json()).toEqual({ value: "new" });
  });

  it("deleteCacheKey removes the entry from Redis and memory so the next read is fresh", async () => {
    let value = "before";
    const fn = async () => new Response(JSON.stringify({ value }), { status: 200 });

    await withCache("auth:me:v1:user-1", 60_000, fn);
    expect((await withCache("auth:me:v1:user-1", 60_000, fn)).headers.get("X-Cache")).toBe("HIT");

    value = "after";
    await deleteCacheKey("auth:me:v1:user-1");
    expect(mockRedis.del).toHaveBeenCalledWith("cache:api:v1:auth:me:v1:user-1");

    const res = await withCache("auth:me:v1:user-1", 60_000, fn);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(await res.json()).toEqual({ value: "after" });
  });

  it("deleteCacheKey still clears memory and does not throw when Redis fails", async () => {
    const fn = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    await withCache("auth:me:v1:user-2", 60_000, fn);

    vi.mocked(getRedisClient).mockReturnValueOnce({
      del: vi.fn().mockRejectedValue(new Error("Connection lost")),
    } as unknown as ReturnType<typeof getRedisClient>);

    await expect(deleteCacheKey("auth:me:v1:user-2")).resolves.toBeUndefined();
  });
});

describe("api-cache coalescing of concurrent misses", () => {
  beforeEach(() => {
    mockRedisData.clear();
    vi.clearAllMocks();
  });

  /** A computation the test finishes by hand, so callers can overlap. */
  function gate(make: () => Response) {
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    const fn = vi.fn(async () => {
      await open;
      return make();
    });
    return { fn, release };
  }

  it("runs the computation once for callers that arrive while it is running", async () => {
    const { fn, release } = gate(() => new Response(JSON.stringify({ n: 1 }), { status: 200 }));

    const calls = [1, 2, 3].map(() => withCache("co:same-key", 60_000, fn));
    release();
    const responses = await Promise.all(calls);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(await Promise.all(responses.map((r) => r.json()))).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }]);
    expect(responses.map((r) => r.headers.get("X-Cache")).sort()).toEqual(["COALESCED", "COALESCED", "MISS"]);
  });

  it("does not share work between different keys", async () => {
    const { fn, release } = gate(() => new Response("{}", { status: 200 }));

    const calls = [withCache("co:key-a", 60_000, fn), withCache("co:key-b", 60_000, fn)];
    release();
    await Promise.all(calls);

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives every caller the failure, then lets the next request try again", async () => {
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    const failing = vi.fn(async () => {
      await open;
      throw new Error("db down");
    });

    const calls = [withCache("co:fails", 60_000, failing), withCache("co:fails", 60_000, failing)];
    const settled = Promise.allSettled(calls);
    release();
    const results = await settled;

    expect(failing).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);

    const recovered = await withCache("co:fails", 60_000, async () => new Response('{"ok":true}', { status: 200 }));
    expect(recovered.status).toBe(200);
    expect(recovered.headers.get("X-Cache")).toBe("MISS");
  });

  it("never hands a response that sets a cookie to another caller", async () => {
    let issued = 0;
    const { fn, release } = gate(() => {
      issued += 1;
      return new Response(`{"user":${issued}}`, { status: 200, headers: { "set-cookie": `sid=${issued}` } });
    });

    const calls = [withCache("co:cookie", 60_000, fn), withCache("co:cookie", 60_000, fn)];
    release();
    const [first, second] = await Promise.all(calls);

    expect(fn).toHaveBeenCalledTimes(2);
    expect(first.headers.get("set-cookie")).toBe("sid=1");
    expect(second.headers.get("set-cookie")).toBe("sid=2");
  });

  it("shares a failure status among overlapping callers but does not cache it", async () => {
    const { fn, release } = gate(() => new Response('{"message":"nope"}', { status: 500 }));

    const calls = [withCache("co:error", 60_000, fn), withCache("co:error", 60_000, fn)];
    release();
    const responses = await Promise.all(calls);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(responses.map((r) => r.status)).toEqual([500, 500]);
    expect(mockRedis.set).not.toHaveBeenCalled();
    expect(responses[0].headers.get("X-Cache")).toBeNull();
  });

  it("returns a body-less status such as 204 without throwing", async () => {
    const res = await withCache("co:no-content", 60_000, async () => new Response(null, { status: 204 }));
    expect(res.status).toBe(204);
  });
});
