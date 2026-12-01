import { afterEach, describe, expect, it, vi } from "vitest";

const SECRET = "super-secret-value-123";

/** A complete production environment for student-web. */
const full = (): Record<string, string> => ({
  NODE_ENV: "production",
  DATABASE_URL: `postgresql://u:${SECRET}@db.example.test:6543/app`,
  JWT_PRIVATE_KEY: SECRET,
  JWT_PUBLIC_KEY: "public-key",
  REDIS_URL: `rediss://default:${SECRET}@redis.example.test:6379`,
  CRON_SECRET: SECRET,
  CASHFREE_ENV: "production",
  CASHFREE_CLIENT_ID: "app-id",
  CASHFREE_CLIENT_SECRET: SECRET,
  LIVEKIT_API_KEY: "key",
  LIVEKIT_API_SECRET: SECRET,
  LIVEKIT_WS_URL: "wss://live.example.test",
  STORAGE_PROVIDER: "s3",
  STORAGE_ACCESS_KEY: "access",
  STORAGE_SECRET_KEY: SECRET,
});

/** `env` minus the named variables. */
function without(env: Record<string, string>, ...names: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("student-web env check (#31)", () => {
  it("accepts a complete production environment", async () => {
    const { checkEnv } = await import("./env");
    expect(checkEnv(full())).toEqual([]);
  });

  it("names every missing always-required variable", async () => {
    const { checkEnv } = await import("./env");
    const env = without(full(), "DATABASE_URL", "JWT_PRIVATE_KEY", "JWT_PUBLIC_KEY", "REDIS_URL", "CRON_SECRET");
    expect(checkEnv(env)).toEqual([
      "DATABASE_URL is required",
      "JWT_PRIVATE_KEY is required",
      "JWT_PUBLIC_KEY is required",
      "REDIS_URL is required",
      "CRON_SECRET is required",
    ]);
  });

  it("treats a feature with none of its variables as off, and a half-configured one as an error", async () => {
    const { checkEnv } = await import("./env");
    const off = without(full(), "CASHFREE_ENV", "CASHFREE_CLIENT_ID", "CASHFREE_CLIENT_SECRET", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_WS_URL");
    expect(checkEnv(off)).toEqual([]);

    let half = full();
    half = without(half, "CASHFREE_CLIENT_SECRET");
    half = without(half, "LIVEKIT_WS_URL");
    expect(checkEnv(half)).toEqual([
      "Cashfree is partly configured: CASHFREE_CLIENT_SECRET is missing",
      "LiveKit is partly configured: LIVEKIT_WS_URL (or LIVEKIT_URL) is missing",
    ]);
  });

  it("accepts LIVEKIT_URL as the alias of LIVEKIT_WS_URL", async () => {
    const { checkEnv } = await import("./env");
    let env = full();
    env = without(env, "LIVEKIT_WS_URL");
    env.LIVEKIT_URL = "wss://live.example.test";
    expect(checkEnv(env)).toEqual([]);
  });

  it("requires the chosen storage provider's credentials", async () => {
    const { checkEnv } = await import("./env");
    let s3 = full();
    s3 = without(s3, "STORAGE_SECRET_KEY");
    expect(checkEnv(s3)).toEqual(["STORAGE_PROVIDER=s3 needs STORAGE_SECRET_KEY"]);
    const supabase = { ...full(), STORAGE_PROVIDER: "supabase" };
    expect(checkEnv(supabase)).toEqual(["STORAGE_PROVIDER=supabase needs SUPABASE_URL", "STORAGE_PROVIDER=supabase needs SUPABASE_SERVICE_KEY"]);
  });

  it("rejects malformed values by name, never echoing the value", async () => {
    const { checkEnv } = await import("./env");
    const env = { ...full(), CASHFREE_ENV: "prod", DATABASE_URL: SECRET, REDIS_URL: SECRET, STORAGE_PROVIDER: "ftp" };
    const problems = checkEnv(env);
    expect(problems).toEqual([
      "DATABASE_URL must be a postgres:// or postgresql:// URL",
      "REDIS_URL must be a redis:// or rediss:// URL",
      'CASHFREE_ENV must be "production" or "sandbox"',
      'STORAGE_PROVIDER must be "s3", "supabase" or "local"',
    ]);
    expect(problems.join(" ")).not.toContain(SECRET);
  });

  it("fails the boot in production with every problem listed and no values", async () => {
    const { validateEnvOnBoot } = await import("./env");
    const env = { ...full(), CRON_SECRET: "", CASHFREE_ENV: "prod" };
    expect(() => validateEnvOnBoot(env)).toThrow("Invalid environment for student-web (2 problems):\n- CRON_SECRET is required\n- CASHFREE_ENV must be");
    try { validateEnvOnBoot(env); } catch (error) { expect(String(error)).not.toContain(SECRET); }
  });

  it("only warns in development", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { validateEnvOnBoot } = await import("./env");
    expect(() => validateEnvOnBoot({ NODE_ENV: "development" })).not.toThrow();
    expect(String(warn.mock.calls[0]?.[0])).toContain("DATABASE_URL is required");
  });

  it("instrumentation register() runs the check on the Node.js runtime and fails the boot", async () => {
    for (const [name, value] of Object.entries({ ...full(), CRON_SECRET: "" })) vi.stubEnv(name, value);
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("./instrumentation");
    await expect(register()).rejects.toThrow("CRON_SECRET is required");
  });

  it("validates INVOICE_* completeness, GST rate/GSTIN shape, and non-local storage in production", async () => {
    const { checkEnv } = await import("./env");
    const incomplete = { ...full(), INVOICE_ENABLED: "true" };
    const problems = checkEnv(incomplete);
    expect(problems.some((p) => p.includes("Invoicing is partly configured"))).toBe(true);

    const badFormat = {
      ...full(),
      INVOICE_ENABLED: "true",
      INVOICE_SELLER_NAME: "Language Metrics Pvt Ltd",
      INVOICE_SELLER_GSTIN: "BADGSTIN",
      INVOICE_SELLER_ADDRESS: "123 Main Rd, Bengaluru",
      INVOICE_SELLER_STATE: "Karnataka",
      INVOICE_SAC_CODE: "999293",
      INVOICE_GST_RATE_PCT: "180",
      INVOICE_PRICES_TAX_INCLUSIVE: "true",
      INVOICE_DEFAULT_PLACE_OF_SUPPLY: "Karnataka",
      INVOICE_EMAIL_FROM: "invoices@languagemetrics.in",
      INVOICE_STORAGE_BUCKET: "private-invoices",
      INVOICE_STORAGE_PROVIDER: "local",
      RESEND_API_KEY: "re_test_123",
    };
    const formatProblems = checkEnv(badFormat);
    expect(formatProblems).toContain("INVOICE_GST_RATE_PCT must be an integer from 0 to 100");
    expect(formatProblems).toContain("INVOICE_SELLER_GSTIN must be a valid 15-character GSTIN");
    expect(formatProblems).toContain('INVOICE_STORAGE_PROVIDER cannot be "local" in production');

    const valid = {
      ...badFormat,
      INVOICE_SELLER_GSTIN: "29ABCDE1234F1Z5",
      INVOICE_GST_RATE_PCT: "18",
      INVOICE_STORAGE_PROVIDER: "s3",
    };
    expect(checkEnv(valid)).toEqual([]);
    expect(checkEnv({ ...full(), INVOICE_ENABLED: "false", INVOICE_EMAIL_FROM: "billing@languagemetrics.in" })).toEqual([]);
  });
});
