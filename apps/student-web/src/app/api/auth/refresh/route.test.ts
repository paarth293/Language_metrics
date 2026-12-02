import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const dbMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
}));
const tokensMock = vi.hoisted(() => ({
  ACCESS_COOKIE: "lm_student_access_token",
  REFRESH_COOKIE: "lm_student_refresh_token",
  verifyRefreshToken: vi.fn(),
  signAccessToken: vi.fn(async () => "new-access"),
  signRefreshToken: vi.fn(async (_uid: string, sid: string) => `new-refresh-${sid}`),
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));
const redisMock = vi.hoisted(() => ({
  rotateRefreshSessionWithGrace: vi.fn(),
  revokeAllRefreshSessions: vi.fn(async () => {}),
}));

vi.mock("@/lib/db", () => ({
  db: dbMock,
  withDbRetry: async <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/lib/tokens", () => tokensMock);
vi.mock("@/lib/redis-session", () => redisMock);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("student-web POST /api/auth/refresh", () => {
  it("preserves winning sessionId during concurrent grace rotation", async () => {
    tokensMock.verifyRefreshToken.mockResolvedValue({ sub: "student-1", sid: "old-sid" });
    dbMock.user.findUnique.mockResolvedValue({
      id: "student-1",
      email: "s@example.com",
      role: "STUDENT",
      emailVerified: true,
      studentProfile: { name: "Student", status: "ACTIVE" },
    });
    redisMock.rotateRefreshSessionWithGrace.mockResolvedValue({ status: "grace", sessionId: "winning-sid" });

    const { POST } = await import("@/app/api/auth/refresh/route");
    const req = new NextRequest("http://localhost/api/auth/refresh", {
      method: "POST",
      headers: { cookie: "lm_student_refresh_token=rt" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(tokensMock.signRefreshToken).toHaveBeenCalledWith("student-1", "winning-sid");
    expect(redisMock.revokeAllRefreshSessions).not.toHaveBeenCalled();
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes("lm_student_refresh_token=new-refresh-winning-sid"))).toBe(true);
    expect(setCookies.some((c) => c.includes("lm_student_refresh_token=;") && c.includes("Path=/api/auth"))).toBe(true);
  });

  it("returns 503 without clearing cookies on transient DB failure", async () => {
    tokensMock.verifyRefreshToken.mockResolvedValue({ sub: "student-1", sid: "old-sid" });
    dbMock.user.findUnique.mockRejectedValue(new Error("Connection terminated unexpectedly"));

    const { POST } = await import("@/app/api/auth/refresh/route");
    const req = new NextRequest("http://localhost/api/auth/refresh", {
      method: "POST",
      headers: { cookie: "lm_student_refresh_token=rt" },
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
