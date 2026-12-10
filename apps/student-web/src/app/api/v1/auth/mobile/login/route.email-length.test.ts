// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";

// The login lockout is keyed by email address, so an unbounded "address" would
// let anyone write megabyte keys into Redis.

const mocks = vi.hoisted(() => ({ reserve: vi.fn(async () => 0), findUnique: vi.fn(async () => null) }));

vi.mock("@/lib/db", () => ({ db: { user: { findUnique: mocks.findUnique } } }));
vi.mock("@/lib/redis-client", () => ({ getRedisClient: () => null }));
vi.mock("@/lib/redis-session", () => ({ storeRefreshSession: async () => {} }));
vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access",
  signRefreshToken: async () => "refresh",
  ACCESS_TOKEN_TTL_SECONDS: 900,
}));
vi.mock("@/lib/login-lockout", () => ({
  reserveLoginAttempt: mocks.reserve,
  releaseLoginAttempt: async () => {},
  clearFailedLogins: async () => {},
}));

describe("POST /api/v1/auth/mobile/login", () => {
  it("refuses an over-long email before using it", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/v1/auth/mobile/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `${"a".repeat(64)}@${"b".repeat(185)}.test`, password: "Password123!" }),
      })
    );

    expect(res.status).toBe(400);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });
});
