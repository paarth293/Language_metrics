/**
 * The database client is one per process, in production too.
 *
 * Regression for audit finding DB-01: production used to build a new
 * PrismaClient every time this module was evaluated, and Next.js evaluates a
 * workspace package once per bundler layer, so one server instance held
 * several pools behind PgBouncer. The client is now cached on globalThis.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const constructed: Array<Record<string, unknown>> = [];

vi.mock("@prisma/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@prisma/client")>();
  class FakePrismaClient {
    constructor(options: Record<string, unknown>) {
      constructed.push(options);
    }
    $on() {}
  }
  return { ...actual, PrismaClient: FakePrismaClient };
});

vi.mock("./db-alerts", () => ({ onPrismaError: vi.fn() }));

describe("db client singleton", () => {
  beforeEach(() => {
    constructed.length = 0;
    delete (globalThis as { prismaGlobal?: unknown }).prismaGlobal;
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete (globalThis as { prismaGlobal?: unknown }).prismaGlobal;
  });

  it("reuses one client across module evaluations in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@host:6543/db?pgbouncer=true");

    const first = (await import("./index")).db;
    vi.resetModules(); // a second bundler layer evaluating the package again
    const second = (await import("./index")).db;

    expect(second).toBe(first);
    expect(constructed).toHaveLength(1);
  });

  it("still pins connection_limit=1 in production when the URL has none", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@host:6543/db?pgbouncer=true");

    await import("./index");

    const url = new URL(String(constructed[0]?.datasourceUrl));
    expect(url.searchParams.get("connection_limit")).toBe("1");
    expect(url.searchParams.get("pool_timeout")).toBe("20");
  });

  it("does not override a connection_limit the URL already sets", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@host:6543/db?pgbouncer=true&connection_limit=3&pool_timeout=5");

    await import("./index");

    // Nothing to add, so Prisma reads the URL as-is.
    expect(constructed[0]?.datasourceUrl).toBeUndefined();
  });
});
