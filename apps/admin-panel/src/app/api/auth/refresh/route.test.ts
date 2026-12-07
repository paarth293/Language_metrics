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
const redisMock = vi.hoisted(() => {
  class SessionStoreUnavailableError extends Error {}
  return {
    SessionStoreUnavailableError,
    rotateRefreshSessionWithGrace: vi.fn(),
    revokeAllRefreshSessions: vi.fn(async () => {}),
  };
});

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

const activeAdmin = {
  userId: "admin-1",
  email: "a@example.com",
  roleKey: "super_admin",
  isSuperAdmin: true,
  status: "ACTIVE",
};

const nav = (path = "/api/auth/refresh?next=/teachers", cookie = "lm_admin_refresh_token=rt", accept?: string) =>
  new NextRequest(`http://localhost:3003${path}`, {
    headers: { ...(cookie ? { cookie } : {}), ...(accept ? { accept } : {}) },
  });
const post = (cookie = "lm_admin_refresh_token=rt") =>
  new NextRequest("http://localhost:3003/api/auth/refresh", { method: "POST", headers: cookie ? { cookie } : {} });

describe("admin-panel refresh: invalid or expired sessions", () => {
  it.each([
    ["no refresh cookie", ""],
    ["only a teacher cookie (sessions are isolated)", "lm_teacher_refresh_token=teacher-rt"],
  ])("GET with %s goes to /login with session_expired and never reaches the database", async (_n, cookie) => {
    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(nav("/api/auth/refresh?next=/teachers", cookie));

    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("error")).toBe("session_expired");
    expect(location.searchParams.get("next")).toBe("/teachers");
    expect(authMock.verifyRefreshToken).not.toHaveBeenCalled();
    expect(dbMock.adminUser.findUnique).not.toHaveBeenCalled();
  });

  it("GET with an expired or tampered refresh token clears the admin cookies and goes to /login", async () => {
    authMock.verifyRefreshToken.mockResolvedValue(null);

    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(nav());

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("lm_admin_access_token=;"))).toBe(true);
    expect(cookies.some((c) => c.startsWith("lm_admin_refresh_token=;"))).toBe(true);
    expect(redisMock.rotateRefreshSessionWithGrace).not.toHaveBeenCalled();
  });

  it("an admin who is no longer ACTIVE is signed out everywhere and gets no new tokens", async () => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
    dbMock.adminUser.findUnique.mockResolvedValue({ ...activeAdmin, status: "SUSPENDED" });

    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(nav());

    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(redisMock.revokeAllRefreshSessions).toHaveBeenCalledWith("admin-1");
    expect(redisMock.rotateRefreshSessionWithGrace).not.toHaveBeenCalled();
    expect(authMock.signSession).not.toHaveBeenCalled();
  });

  it("POST answers 401 and clears the cookies for an expired session, and 401 with no cookie", async () => {
    authMock.verifyRefreshToken.mockResolvedValue(null);

    const { POST } = await import("@/app/api/auth/refresh/route");
    const expired = await POST(post());
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ message: "Session expired." });
    expect(expired.headers.getSetCookie().some((c) => c.startsWith("lm_admin_refresh_token=;"))).toBe(true);

    expect((await POST(post(""))).status).toBe(401);
  });
});

describe("admin-panel refresh: a dependency outage is 503 and a bug is 500, and neither signs the admin out", () => {
  const outages: Array<[string, () => void]> = [
    ["the database drops the connection", () => dbMock.adminUser.findUnique.mockRejectedValue(new Error("Connection terminated unexpectedly"))],
    [
      "the session store is unreachable",
      () => {
        dbMock.adminUser.findUnique.mockResolvedValue(activeAdmin);
        redisMock.rotateRefreshSessionWithGrace.mockRejectedValue(new redisMock.SessionStoreUnavailableError("down"));
      },
    ],
  ];

  beforeEach(() => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
  });

  it.each(outages)("when %s, a browser navigation gets an HTML page with a Try again link, not bare text", async (_n, arrange) => {
    arrange();

    const { GET } = await import("@/app/api/auth/refresh/route");
    const res = await GET(nav("/api/auth/refresh?next=/teachers%3Fq%3D1", "lm_admin_refresh_token=rt", "text/html,application/xhtml+xml"));

    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("retry-after")).toBe("3");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
    const html = await res.text();
    expect(html).toContain("Try again");
    expect(html).toContain('href="/teachers?q=1"');
    expect(html).toContain("You have not been signed out");
  });

  it.each(outages)("when %s, a non-browser GET and a POST get JSON 503 with Retry-After", async (_n, arrange) => {
    arrange();

    const { GET, POST } = await import("@/app/api/auth/refresh/route");
    for (const res of [await GET(nav()), await POST(post())]) {
      expect(res.status).toBe(503);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get("retry-after")).toBe("3");
      expect(res.headers.getSetCookie()).toEqual([]);
      expect((await res.json()).code).toBe("AUTH_UNAVAILABLE");
    }
    expect(redisMock.revokeAllRefreshSessions).not.toHaveBeenCalled();
  });

  it("our own bug is 500 INTERNAL_ERROR without Retry-After, as JSON and as a page, and keeps the cookies", async () => {
    dbMock.adminUser.findUnique.mockResolvedValue(activeAdmin);
    redisMock.rotateRefreshSessionWithGrace.mockResolvedValue({ status: "rotated", sessionId: "new-sid" });
    authMock.signSession.mockRejectedValueOnce(new TypeError("cannot read properties of undefined")).mockRejectedValueOnce(new TypeError("again"));

    const { GET, POST } = await import("@/app/api/auth/refresh/route");
    const json = await POST(post());
    expect(json.status).toBe(500);
    expect((await json.json()).code).toBe("INTERNAL_ERROR");
    expect(json.headers.get("retry-after")).toBeNull();
    expect(json.headers.getSetCookie()).toEqual([]);

    const page = await GET(nav("/api/auth/refresh?next=/", "lm_admin_refresh_token=rt", "text/html"));
    expect(page.status).toBe(500);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("Something went wrong");
  });

  it("does not echo an unsafe next path into the page", async () => {
    dbMock.adminUser.findUnique.mockRejectedValue(new Error("Connection terminated unexpectedly"));

    const { GET } = await import("@/app/api/auth/refresh/route");
    const evil = await GET(nav("/api/auth/refresh?next=//evil.example", "lm_admin_refresh_token=rt", "text/html"));
    expect(await evil.text()).toContain('href="/"');
    const quote = await GET(nav(`/api/auth/refresh?next=${encodeURIComponent('/x"><script>alert(1)</script>')}`, "lm_admin_refresh_token=rt", "text/html"));
    const html = await quote.text();
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe("admin-panel refresh: repeated attempts", () => {
  beforeEach(() => {
    authMock.verifyRefreshToken.mockResolvedValue({ sub: "admin-1", sid: "old-sid" });
    dbMock.adminUser.findUnique.mockResolvedValue(activeAdmin);
  });

  it("two tabs refreshing with the same token both succeed inside the grace window, onto one session", async () => {
    redisMock.rotateRefreshSessionWithGrace
      .mockResolvedValueOnce({ status: "rotated", sessionId: "winner" })
      .mockResolvedValueOnce({ status: "grace", sessionId: "winner" });

    const { POST } = await import("@/app/api/auth/refresh/route");
    const first = await POST(post());
    const second = await POST(post());

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    for (const res of [first, second]) {
      expect(res.headers.getSetCookie().some((c) => c.includes("lm_admin_refresh_token=new-refresh-winner"))).toBe(true);
    }
    expect(redisMock.revokeAllRefreshSessions).not.toHaveBeenCalled();
  });

  it("replaying a token outside the grace window is refused and revokes every session", async () => {
    redisMock.rotateRefreshSessionWithGrace.mockResolvedValue({ status: "reused" });

    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(post());

    expect(res.status).toBe(401);
    expect(redisMock.revokeAllRefreshSessions).toHaveBeenCalledWith("admin-1");
    expect(authMock.signSession).not.toHaveBeenCalled();
  });

  it("an outage followed by recovery: the first attempt keeps the session, the next one succeeds", async () => {
    redisMock.rotateRefreshSessionWithGrace
      .mockRejectedValueOnce(new redisMock.SessionStoreUnavailableError("down"))
      .mockResolvedValueOnce({ status: "rotated", sessionId: "after-outage" });

    const { POST } = await import("@/app/api/auth/refresh/route");
    const down = await POST(post());
    expect(down.status).toBe(503);
    expect(down.headers.getSetCookie()).toEqual([]);

    const up = await POST(post());
    expect(up.status).toBe(200);
    expect(up.headers.getSetCookie().some((c) => c.includes("new-refresh-after-outage"))).toBe(true);
  });
});
