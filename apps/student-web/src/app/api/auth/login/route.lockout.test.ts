// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// #35: the login route must refuse an account after repeated failures, not
// just limit per IP.
const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  compare: vi.fn(),
  reserve: vi.fn(async () => 0),
  release: vi.fn(async () => {}),
  clearFailed: vi.fn(async () => {}),
}));

vi.mock("@/lib/db", () => ({ db: { user: { findUnique: mocks.findUnique } } }));
vi.mock("bcryptjs", () => ({ default: { compare: mocks.compare } }));
vi.mock("@/lib/login-lockout", () => ({
  reserveLoginAttempt: mocks.reserve,
  releaseLoginAttempt: mocks.release,
  clearFailedLogins: mocks.clearFailed,
}));
vi.mock("@/lib/rate-limit", () => ({ exceedsMaxBodySize: () => false }));
vi.mock("@/lib/redis-client", () => ({ getRedisClient: () => null }));
vi.mock("@/lib/redis-session", () => ({ storeRefreshSession: async () => {} }));
vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access", signRefreshToken: async () => "refresh",
  accessCookieOptions: { path: "/" }, refreshCookieOptions: { path: "/" },
  ACCESS_COOKIE: "a", REFRESH_COOKIE: "r",
}));

const EMAIL = "student@example.test";
const login = () => new Request("https://example.test/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: "Password123!" }),
});

beforeEach(() => {
  vi.resetModules();
  for (const m of Object.values(mocks)) m.mockClear();
  mocks.reserve.mockResolvedValue(0);
  mocks.compare.mockResolvedValue(false);
  mocks.findUnique.mockResolvedValue({
    id: "u1", email: EMAIL, passwordHash: "hash", role: "STUDENT", emailVerified: true,
    studentProfile: { name: "S", status: "ACTIVE" },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/login lockout (#35)", () => {
  it("answers 429 with Retry-After while the account is locked out", async () => {
    mocks.reserve.mockResolvedValue(540);
    const { POST } = await import("./route");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- NextRequest shape is satisfied by Request here.
    const res = await POST(login() as any);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("540");
    // Locked out before any database work or bcrypt comparison.
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.compare).not.toHaveBeenCalled();
  });

  it.each([
    ["a wrong password", false],
    ["an unknown email", true],
  ])("keeps the attempt counted for %s", async (_label, unknown) => {
    if (unknown) mocks.findUnique.mockResolvedValue(null);
    const { POST } = await import("./route");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above.
    expect((await POST(login() as any)).status).toBe(401);
    expect(mocks.reserve).toHaveBeenCalledWith(EMAIL);
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.clearFailed).not.toHaveBeenCalled();
  });

  it("does not count an attempt that ended in a server error", async () => {
    mocks.findUnique.mockRejectedValue(new Error("database is down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { POST } = await import("./route");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above.
    expect((await POST(login() as any)).status).toBe(500);
    expect(mocks.release).toHaveBeenCalledWith(EMAIL);
  });

  it("clears the count after a successful login", async () => {
    mocks.compare.mockResolvedValue(true);
    const { POST } = await import("./route");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above.
    expect((await POST(login() as any)).status).toBe(200);
    expect(mocks.clearFailed).toHaveBeenCalledWith(EMAIL);
  });
});
