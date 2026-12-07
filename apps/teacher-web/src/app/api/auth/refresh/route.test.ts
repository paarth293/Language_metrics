import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyRefreshToken = vi.fn();
const findUnique = vi.fn();
const rotate = vi.fn();
const revokeAll = vi.fn(async () => {});

vi.mock("@/lib/tokens", () => ({
  verifyRefreshToken: (...args: unknown[]) => verifyRefreshToken(...args),
  signAccessToken: vi.fn(async () => "new-access"),
  signRefreshToken: vi.fn(async () => "new-refresh"),
  accessCookieOptions: { httpOnly: true, path: "/" },
  refreshCookieOptions: { httpOnly: true, path: "/" },
}));
vi.mock("@/lib/redis-session", () => ({
  rotateRefreshSessionWithGrace: (...args: unknown[]) => rotate(...args),
  revokeAllRefreshSessions: (...args: unknown[]) => revokeAll(...args),
  SessionStoreUnavailableError: class SessionStoreUnavailableError extends Error {},
}));
vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: (...args: unknown[]) => findUnique(...args) } },
  withDbRetry: (fn: () => unknown) => fn(),
}));
vi.mock("@repo/database", () => ({
  isTransientDbError: (error: unknown) => (error as { code?: string } | null)?.code === "P1001",
}));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }) }));

import { POST } from "./route";
import { SessionStoreUnavailableError } from "@/lib/redis-session";

const post = (cookie = "lm_teacher_refresh_token=rt") =>
  POST(new NextRequest("https://www.languagemetrics.in/api/auth/refresh", { method: "POST", headers: cookie ? { cookie } : {} }));

beforeEach(() => {
  vi.clearAllMocks();
  verifyRefreshToken.mockResolvedValue({ sub: "user-1", sid: "sess-1" });
  rotate.mockResolvedValue({ status: "rotated", sessionId: "sess-2" });
  findUnique.mockResolvedValue({
    id: "user-1",
    role: "TEACHER",
    email: "t@example.com",
    emailVerified: true,
    studentProfile: null,
    teacherProfile: { name: "Asha" },
  });
});

describe("POST /api/auth/refresh", () => {
  it("rotates the session and sets both cookies", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.cookies.get("lm_teacher_access_token")?.value).toBe("new-access");
    expect(res.cookies.get("lm_teacher_refresh_token")?.value).toBe("new-refresh");
  });

  it("answers 401 without a refresh token", async () => {
    expect((await post("")).status).toBe(401);
  });

  it("answers 401 and clears the cookies for an invalid refresh token", async () => {
    verifyRefreshToken.mockResolvedValue(null);
    const res = await post();
    expect(res.status).toBe(401);
    expect(res.cookies.get("lm_teacher_access_token")?.value).toBe("");
  });

  it("answers 401 and revokes everything when a rotated token is reused", async () => {
    rotate.mockResolvedValue({ status: "reused" });
    const res = await post();
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("SESSION_STOLEN");
    expect(revokeAll).toHaveBeenCalledWith("user-1");
  });

  it("answers 503 with Retry-After when the session store is down, and keeps the cookies", async () => {
    rotate.mockRejectedValue(new SessionStoreUnavailableError());

    const res = await post();

    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("3");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ code: "AUTH_UNAVAILABLE" });
    expect(res.cookies.get("lm_teacher_access_token")).toBeUndefined();
    expect(revokeAll).not.toHaveBeenCalled();
  });

  it("answers 503 when the database is briefly unreachable", async () => {
    findUnique.mockRejectedValue(Object.assign(new Error("can't reach"), { code: "P1001" }));
    expect((await post()).status).toBe(503);
  });

  it("answers 500, not a retryable 503, for an error that is not an outage", async () => {
    findUnique.mockRejectedValue(new TypeError("bug"));

    const res = await post();

    expect(res.status).toBe(500);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(await res.json()).toMatchObject({ code: "INTERNAL_ERROR" });
  });
});
