import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyRefreshToken = vi.fn<(...args: unknown[]) => unknown>();
const findUnique = vi.fn<(...args: unknown[]) => unknown>();
const rotate = vi.fn<(...args: unknown[]) => unknown>();
const revokeAll = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});

vi.mock("@/lib/tokens", () => ({
  ACCESS_COOKIE: "lm_student_access_token",
  REFRESH_COOKIE: "lm_student_refresh_token",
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

import { GET } from "./route";
import { SessionStoreUnavailableError } from "@/lib/redis-session";

const ORIGIN = "https://student.example.com";
const get = (next: string, accept?: string) =>
  GET(
    new NextRequest(`${ORIGIN}/api/auth/silent-refresh?next=${encodeURIComponent(next)}`, {
      headers: { cookie: "lm_student_refresh_token=rt", ...(accept ? { accept } : {}) },
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  verifyRefreshToken.mockResolvedValue({ sub: "user-1", sid: "sess-1" });
  findUnique.mockResolvedValue({ id: "user-1", role: "STUDENT", emailVerified: true, studentProfile: { status: "ACTIVE" } });
  rotate.mockResolvedValue({ status: "rotated", sessionId: "sess-2" });
});

describe("GET /api/auth/silent-refresh (student-web) when a dependency is down", () => {
  it("answers a navigation with an HTML page and a Try again button, keeping the user signed in", async () => {
    rotate.mockRejectedValue(new SessionStoreUnavailableError());

    const res = await get("/student/dashboard", "text/html");

    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("retry-after")).toBe("3");
    expect(await res.text()).toContain('<a href="/student/dashboard">Try again</a>');
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(revokeAll).not.toHaveBeenCalled();
  });

  it("answers anything else with JSON", async () => {
    findUnique.mockRejectedValue(Object.assign(new Error("db"), { code: "P1001" }));
    const res = await get("/student/dashboard", "*/*");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "AUTH_UNAVAILABLE" });
  });

  it("treats a bug of our own as 500, not as a retryable outage", async () => {
    findUnique.mockRejectedValue(new TypeError("bug"));
    const res = await get("/student/dashboard", "*/*");
    expect(res.status).toBe(500);
    expect(res.headers.get("retry-after")).toBeNull();
  });
});
