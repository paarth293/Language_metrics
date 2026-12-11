// @vitest-environment node
/**
 * The Lua scripts behind the auth protections, against a real Redis server.
 * Skipped unless TEST_REDIS_URL is set, e.g.
 *
 *   TEST_REDIS_URL=redis://127.0.0.1:6379 npx vitest run auth-protections
 *
 * Every key it writes is unique to the run, but use a scratch server anyway.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_REDIS_URL;
const run = randomUUID().slice(0, 8);
const emailFor = (name: string) => `${name}-${run}@college.test`;

describe.skipIf(!url)("auth protections on a real Redis", () => {
  const instances: Awaited<ReturnType<typeof loadInstance>>[] = [];

  /** A fresh copy of the modules with its own connection: one server instance. */
  async function loadInstance() {
    vi.resetModules();
    const client = (await import("./redis-client")).getRedisClient()!;
    return {
      client,
      limits: await import("./auth-limits"),
      proof: await import("./registration-verification"),
      lockout: await import("./login-lockout"),
    };
  }

  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REDIS_URL", url!);
    instances.push(await loadInstance(), await loadInstance());
  });

  afterAll(async () => {
    await Promise.all(instances.map((i) => i.client.quit()));
    vi.unstubAllEnvs();
  });

  const allowed = (results: { allowed: boolean }[]) => results.filter((r) => r.allowed).length;

  it("lets 200 registrations from one address through, and shares the count between instances", async () => {
    const [a, b] = instances as [(typeof instances)[0], (typeof instances)[0]];
    const rule = a.limits.authLimits.registerIp(`college-${run}`);

    const first = await Promise.all(
      Array.from({ length: 200 }, (_, i) => (i % 2 ? a : b).limits.consumeLimits([rule]))
    );
    expect(allowed(first)).toBe(200);

    // 500 more at once across both instances: only the remaining 100 get in.
    const more = await Promise.all(
      Array.from({ length: 500 }, (_, i) => (i % 2 ? a : b).limits.consumeLimits([rule]))
    );
    expect(allowed(more)).toBe(100);
    // Rejected requests are not recorded, so they cannot extend the block.
    expect(await a.client.zcard(rule.key)).toBe(300);
  });

  it("limits one email address however many instances it hits", async () => {
    const [a, b] = instances as [(typeof instances)[0], (typeof instances)[0]];
    const rule = a.limits.authLimits.registerEmail(emailFor("one"));

    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).limits.consumeLimits([rule]))
    );

    expect(allowed(results)).toBe(5);
  });

  it("records nothing when any one rule is full", async () => {
    const { limits, client } = instances[0]!;
    const full = { key: `rl:test:full:${run}`, windowMs: 60_000, max: 1 };
    const open = { key: `rl:test:open:${run}`, windowMs: 60_000, max: 10 };
    await limits.consumeLimits([full]);

    const result = await limits.consumeLimits([open, full]);

    expect(result).toMatchObject({ allowed: false, rule: full });
    expect(await client.zcard(open.key)).toBe(0);
  });

  it("sends one code for parallel requests, and frees the slot if sending failed", async () => {
    const { limits } = instances[0]!;
    const email = emailFor("send");

    const results = await Promise.all(Array.from({ length: 20 }, () => limits.reserveCodeEmail(email)));
    const winners = results.filter((r) => r.ok);
    expect(winners).toHaveLength(1);

    await (winners[0] as { release: () => Promise<void> }).release();
    expect((await instances[1]!.limits.reserveCodeEmail(email)).ok).toBe(true);
  });

  it("allows 5 guesses at a code, even all at once", async () => {
    const { proof } = instances[0]!;
    const email = emailFor("guess");
    await proof.saveRegistrationCode(email, "stored-hash");

    const attempts = await Promise.all(Array.from({ length: 30 }, () => proof.takeCodeAttempt(email)));

    expect(attempts.filter((a) => a.status === "ok")).toHaveLength(5);
  });

  it("exchanges a code for one token, which can be consumed once", async () => {
    const [a, b] = instances as [(typeof instances)[0], (typeof instances)[0]];
    const email = emailFor("proof");
    await a.proof.saveRegistrationCode(email, "stored-hash");

    const tokens = await Promise.all(
      Array.from({ length: 10 }, () => a.proof.exchangeCodeForProof(email, "stored-hash"))
    );
    const issued = tokens.filter(Boolean) as string[];
    expect(issued).toHaveLength(1);
    const token = issued[0]!;

    // Another address cannot use it, and trying does not burn it.
    expect(await b.proof.consumeRegistrationProof(token, emailFor("thief"))).toBeNull();

    const consumed = await Promise.all(
      Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).proof.consumeRegistrationProof(token, email))
    );
    const winners = consumed.filter(Boolean);
    expect(winners).toHaveLength(1);
    expect(await a.proof.consumeRegistrationProof(token, email)).toBeNull();

    // After a failed database write the token is put back, once.
    await winners[0]!.restore();
    expect(await b.proof.consumeRegistrationProof(token, email)).not.toBeNull();
  });

  it("expires proof tokens", async () => {
    const { proof, client } = instances[0]!;
    const email = emailFor("expiry");
    await proof.saveRegistrationCode(email, "stored-hash");
    const token = (await proof.exchangeCodeForProof(email, "stored-hash"))!;
    const key = `reg-proof:${createHash("sha256").update(token).digest("hex")}`;

    const ttl = await client.ttl(key);
    expect(ttl).toBeGreaterThan(1_700);
    expect(ttl).toBeLessThanOrEqual(1_800);

    await client.pexpire(key, 20);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(await proof.consumeRegistrationProof(token, email)).toBeNull();
  });

  it("locks an account after 5 parallel wrong passwords across instances", async () => {
    const [a, b] = instances as [(typeof instances)[0], (typeof instances)[0]];
    const email = emailFor("login");

    const waits = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).lockout.reserveLoginAttempt(email))
    );
    expect(waits.filter((wait) => wait === 0)).toHaveLength(5);
    expect(await a.lockout.reserveLoginAttempt(email)).toBeGreaterThan(800);

    await a.lockout.releaseLoginAttempt(email);
    expect(await b.lockout.reserveLoginAttempt(email)).toBe(0);
    await b.lockout.clearFailedLogins(email);
    expect(await a.lockout.reserveLoginAttempt(email)).toBe(0);
  });

  it("fails closed with a 503 when Redis cannot be reached", async () => {
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = await loadInstance();
    const started = Date.now();

    const response = await down.limits.enforceLimits([down.limits.authLimits.loginIp("x")], "slow down");

    expect(response?.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(4_000);
    down.client.disconnect();
    vi.stubEnv("REDIS_URL", url!);
  });
});
