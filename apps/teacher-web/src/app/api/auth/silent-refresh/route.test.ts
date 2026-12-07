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
vi.mock("@repo/database", () => ({
  isTransientDbError: (error: unknown) => (error as { code?: string } | null)?.code === "P1001",
}));
vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: (...args: unknown[]) => findUnique(...args) } },
  withDbRetry: (fn: () => unknown) => fn(),
}));

import { GET } from "./route";
import { SessionStoreUnavailableError } from "@/lib/redis-session";

const ORIGIN = "https://www.languagemetrics.in";

function get(next: string, { refresh = true, accept }: { refresh?: boolean; accept?: string } = {}) {
  return GET(
    new NextRequest(`${ORIGIN}/api/auth/silent-refresh?next=${encodeURIComponent(next)}`, {
      headers: {
        ...(refresh ? { cookie: "lm_teacher_refresh_token=rt" } : {}),
        ...(accept ? { accept } : {}),
      },
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  verifyRefreshToken.mockResolvedValue({ sub: "user-1", sid: "sess-1" });
  rotate.mockResolvedValue({ status: "rotated", sessionId: "sess-2" });
  findUnique.mockResolvedValue({
    id: "user-1",
    email: "teacher@example.com",
    role: "TEACHER",
    emailVerified: true,
    studentProfile: null,
  });
});

describe("GET /api/auth/silent-refresh", () => {
  it("renews the session and returns the visitor to the page they asked for", async () => {
    const res = await get("/teacher/students?page=2");

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/teacher/students?page=2`);
    expect(res.cookies.get("lm_teacher_access_token")?.value).toBe("new-access");
  });

  it("sends a still-unverified account to the code-entry page, not back to a page that would redirect it again", async () => {
    findUnique.mockResolvedValue({
      id: "user-1",
      email: "teacher@example.com",
      role: "TEACHER",
      emailVerified: false,
      studentProfile: null,
    });

    const res = await get("/teacher/dashboard");

    expect(res.headers.get("location")).toBe(`${ORIGIN}/verify-email?email=teacher%40example.com`);
  });

  it("sends a guest without a refresh token to the portal login with next preserved", async () => {
    const res = await get("/teacher/dashboard", { refresh: false });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/login/teacher?next=%2Fteacher%2Fdashboard`);
  });

  it("clears cookies and explains why when the refresh token is rejected", async () => {
    verifyRefreshToken.mockResolvedValue(null);

    const res = await get("/student/classes");

    expect(res.headers.get("location")).toBe(
      `${ORIGIN}/login/student?next=%2Fstudent%2Fclasses&reason=session_expired`
    );
    expect(res.cookies.get("lm_teacher_access_token")?.value).toBe("");
  });

  it("revokes every session and says so when a reused refresh token is detected", async () => {
    rotate.mockResolvedValue({ status: "reused" });

    const res = await get("/teacher/dashboard");

    expect(res.headers.get("location")).toBe(
      `${ORIGIN}/login/teacher?next=%2Fteacher%2Fdashboard&reason=security`
    );
    expect(revokeAll).toHaveBeenCalledWith("user-1");
  });

  it("refuses an off-site next and falls back to the site root", async () => {
    const res = await get("//evil.example/path");
    expect(res.headers.get("location")).toBe(`${ORIGIN}/`);
  });
});

describe("GET /api/auth/silent-refresh: when a dependency is down", () => {
  it("answers a browser navigation with an HTML page, not bare text, and does not sign the user out", async () => {
    rotate.mockRejectedValue(new SessionStoreUnavailableError());

    const res = await get("/teacher/dashboard", { accept: "text/html,application/xhtml+xml" });

    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("retry-after")).toBe("3");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain('<a href="/teacher/dashboard">Try again</a>');
    expect(html).toContain("You have not been signed out");
    // Neither the cookies nor the redirect location are touched: no logout, no loop through the proxy.
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(revokeAll).not.toHaveBeenCalled();
  });

  it("answers anything that is not a navigation with the JSON the other auth routes use", async () => {
    findUnique.mockRejectedValue(Object.assign(new Error("db down"), { code: "P1001" }));

    const res = await get("/teacher/dashboard", { accept: "*/*" });

    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({
      code: "AUTH_UNAVAILABLE",
      message: "Authentication service temporarily unavailable. Please retry.",
    });
  });

  it("reports a bug of our own as 500 with no Retry-After, since waiting will not help", async () => {
    findUnique.mockRejectedValue(new TypeError("cannot read properties of undefined"));

    const res = await get("/teacher/dashboard", { accept: "*/*" });

    expect(res.status).toBe(500);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(JSON.stringify(await res.json())).not.toContain("undefined");
  });

  it("puts a hostile next value in the retry link harmlessly", async () => {
    rotate.mockRejectedValue(new SessionStoreUnavailableError());

    const res = await get('/x"><script>alert(1)</script>', { accept: "text/html" });

    const html = await res.text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
  });
});
