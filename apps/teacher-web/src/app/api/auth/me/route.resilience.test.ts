import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const dbMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
}));
const tokensMock = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: dbMock,
  withDbRetry: async <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/lib/tokens", () => tokensMock);
vi.mock("@/lib/api-cache", () => ({
  withCache: async (_key: string, _ttl: number, fn: () => Promise<Response>) => fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/auth/me resilience", () => {
  it("returns 200 { user: null } only when neither access nor refresh cookie is present", async () => {
    const { GET } = await import("@/app/api/auth/me/route");
    const res = await GET(new NextRequest("http://localhost/api/auth/me"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: null });
  });

  it("returns 401 when access cookie is missing or expired while refresh cookie exists", async () => {
    const { GET } = await import("@/app/api/auth/me/route");
    const res = await GET(
      new NextRequest("http://localhost/api/auth/me", {
        headers: { cookie: "lm_teacher_refresh_token=valid-refresh" },
      })
    );
    expect(res.status).toBe(401);
  });

  it("returns 503 instead of 200 { user: null } when the database query fails", async () => {
    tokensMock.verifyAccessToken.mockResolvedValue({ sub: "user-1", role: "TEACHER", emailVerified: true });
    dbMock.$queryRaw.mockRejectedValue(new Error("Connection terminated unexpectedly"));

    const { GET } = await import("@/app/api/auth/me/route");
    const res = await GET(
      new NextRequest("http://localhost/api/auth/me", {
        headers: { cookie: "lm_teacher_access_token=valid-access" },
      })
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("3");
  });
});
