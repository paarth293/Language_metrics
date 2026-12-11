import { beforeEach, describe, expect, it, vi } from "vitest";

// #35: login was limited per IP only, so credential stuffing spread over many
// addresses could keep guessing one account for ever.
// These run against the in-process store; the Redis script itself is covered
// against a real server in auth-limits.redis.test.ts.
const state = vi.hoisted(() => ({ client: null as Record<string, unknown> | null }));
vi.mock("./redis-client", () => ({ getRedisClient: () => state.client }));

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  state.client = null;
});

const EMAIL = "student@example.test";

/** Five wrong passwords in a row. */
async function failFiveTimes(m: typeof import("./login-lockout"), email = EMAIL) {
  for (let i = 0; i < 5; i++) expect(await m.reserveLoginAttempt(email)).toBe(0);
}

describe("per-email login lockout (#35)", () => {
  it("locks the account out after 5 failures and reports how long to wait", async () => {
    const m = await import("./login-lockout");
    await failFiveTimes(m);
    const wait = await m.reserveLoginAttempt(EMAIL);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(15 * 60);
  });

  it("allows only 5 of many parallel guesses", async () => {
    const m = await import("./login-lockout");
    const waits = await Promise.all(Array.from({ length: 50 }, () => m.reserveLoginAttempt(EMAIL)));
    expect(waits.filter((wait) => wait === 0)).toHaveLength(5);
  });

  it("treats the email case-insensitively, so EMAIL and email share a count", async () => {
    const m = await import("./login-lockout");
    await failFiveTimes(m, EMAIL.toUpperCase());
    expect(await m.reserveLoginAttempt(` ${EMAIL} `)).toBeGreaterThan(0);
  });

  it("forgets failures after a successful login", async () => {
    const m = await import("./login-lockout");
    await failFiveTimes(m);
    await m.clearFailedLogins(EMAIL);
    expect(await m.reserveLoginAttempt(EMAIL)).toBe(0);
  });

  it("does not count an attempt that was released", async () => {
    const m = await import("./login-lockout");
    for (let i = 0; i < 20; i++) {
      expect(await m.reserveLoginAttempt(EMAIL)).toBe(0);
      await m.releaseLoginAttempt(EMAIL);
    }
  });

  it("counts each account separately", async () => {
    const m = await import("./login-lockout");
    await failFiveTimes(m);
    expect(await m.reserveLoginAttempt("someone.else@example.test")).toBe(0);
  });

  it("refuses to allow unlimited guesses when Redis is down", async () => {
    state.client = {
      eval: async () => {
        throw new Error("Connection is closed.");
      },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await import("./login-lockout");
    await expect(m.reserveLoginAttempt(EMAIL)).rejects.toThrow("Authentication store is unavailable.");
  });

  it("refuses in production when Redis is not configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await import("./login-lockout");
    await expect(m.reserveLoginAttempt(EMAIL)).rejects.toThrow("Authentication store is unavailable.");
  });
});
