import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const dbMock = vi.hoisted(() => ({
  adminUser: { findUnique: vi.fn() },
}));
const authMock = vi.hoisted(() => ({
  verifyRefreshToken: vi.fn(),
  signSession: vi.fn(async () => "new-access"),
  signRefreshToken: vi.fn(async (_uid: string, sid: string) => `new-refresh-${sid}`),
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));
const redisMock = vi.hoisted(() => ({
  rotateRefreshSessionWithGrace: vi.fn(),
  revokeAllRefreshSessions: vi.fn(async () => {}),
}));

vi.mock("@repo/database", () => ({
  db: dbMock,
  withDbRetry: async <T>(fn: () => Promise<T>) => fn(),
  isTransientDbError: (err: unknown) =>
    err instanceof Error && err.message.includes("Connection terminated"),
}));
vi.mock("@/lib/auth", () => authMock);
vi.mock("@/lib/redis-session", () => redisMock);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("admin-panel GET /api/auth/refresh", () => {
  it("defaults redirect to / (not /dashboard) and rejects open redirects", async () => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
    dbMock.adminUser.findUnique.mockResolvedValue({
      userId: "admin-1",
      email: "a@example.com",
      roleKey: "super_admin",
      isSuperAdmin: true,
      status: "ACTIVE",
    });
    redisMock.rotateRefreshSessionWithGrace.mockResolvedValue({ status: "rotated", sessionId: "new-sid" });

    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(
      new NextRequest("http://localhost:3003/api/auth/refresh?next=//evil.example", {
        headers: { cookie: "lm_admin_refresh_token=rt" },
      })
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3003/");
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes("lm_admin_refresh_token=new-refresh-new-sid"))).toBe(true);
    expect(setCookies.some((c) => c.includes("lm_admin_refresh_token=;") && c.includes("Path=/api/auth"))).toBe(true);
  });

  it("clears lm_admin_refresh_token on both path=/ and path=/api/auth when reused", async () => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
    dbMock.adminUser.findUnique.mockResolvedValue({
      userId: "admin-1",
      email: "a@example.com",
      roleKey: "super_admin",
      isSuperAdmin: true,
      status: "ACTIVE",
    });
    redisMock.rotateRefreshSessionWithGrace.mockResolvedValue({ status: "reused" });

    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(
      new NextRequest("http://localhost:3003/api/auth/refresh", {
        headers: { cookie: "lm_admin_refresh_token=rt" },
      })
    );
    expect(res.status).toBe(307);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes("lm_admin_refresh_token=;") && c.includes("Path=/;"))).toBe(true);
    expect(setCookies.some((c) => c.includes("lm_admin_refresh_token=;") && c.includes("Path=/api/auth"))).toBe(true);
  });

  it("returns 503 without clearing cookies on DB failure", async () => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
    dbMock.adminUser.findUnique.mockRejectedValue(new Error("Connection terminated unexpectedly"));

    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(
      new NextRequest("http://localhost:3003/api/auth/refresh", {
        headers: { cookie: "lm_admin_refresh_token=rt" },
      })
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("POST /api/auth/refresh issues refreshed cookies as JSON 200", async () => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
    dbMock.adminUser.findUnique.mockResolvedValue({
      userId: "admin-1",
      email: "a@example.com",
      roleKey: "super_admin",
      isSuperAdmin: true,
      status: "ACTIVE",
    });
    redisMock.rotateRefreshSessionWithGrace.mockResolvedValue({ status: "rotated", sessionId: "new-sid" });

    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(
      new NextRequest("http://localhost:3003/api/auth/refresh", {
        method: "POST",
        headers: { cookie: "lm_admin_refresh_token=rt" },
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes("lm_admin_refresh_token=new-refresh-new-sid"))).toBe(true);
  });
});
