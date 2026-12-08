import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const exchangeGoogleCode = vi.fn();
const oauthFind = vi.fn();
const storeRefreshSession = vi.fn(async () => {});

vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access",
  signRefreshToken: async () => "refresh",
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));
vi.mock("@/lib/redis-session", () => ({ storeRefreshSession: (...a: unknown[]) => storeRefreshSession(...(a as [])) }));
vi.mock("@/lib/db", () => ({ db: { oAuthAccount: { findUnique: (...a: unknown[]) => oauthFind(...a) } } }));
vi.mock("@/lib/oauth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/oauth")>("@/lib/oauth");
  return { ...actual, exchangeGoogleCode: (...a: unknown[]) => exchangeGoogleCode(...a) };
});

import { GET as start } from "./google/route";
import { GET as callback } from "./callback/google/route";

const WWW = "https://www.example.org";
const VERCEL = "https://project.vercel.app";

beforeEach(() => {
  vi.resetAllMocks();
  process.env.GOOGLE_CLIENT_ID = "client-id";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";
  process.env.JWT_PRIVATE_KEY = "k";
  process.env.JWT_PUBLIC_KEY = "k";
  // A build that was configured for the other host: the case that broke sign-in.
  process.env.NEXT_PUBLIC_APP_URL = VERCEL;
  storeRefreshSession.mockResolvedValue(undefined);
});

describe("GET /api/auth/oauth/google", () => {
  it("sends Google a redirect URI on the host the user started on, whatever the build was configured with", async () => {
    const res = await start(new NextRequest(`${WWW}/api/auth/oauth/google?role=teacher`));

    expect(res.status).toBe(307);
    const google = new URL(res.headers.get("location")!);
    expect(google.host).toBe("accounts.google.com");
    expect(google.searchParams.get("redirect_uri")).toBe(`${WWW}/api/auth/oauth/callback/google`);
    expect(res.cookies.get("oauth_state")?.value).toBe(google.searchParams.get("state")!.split(":")[0]);
  });

  it("rejects a role other than student or teacher", async () => {
    expect((await start(new NextRequest(`${WWW}/api/auth/oauth/google?role=admin`))).status).toBe(400);
  });
});

describe("GET /api/auth/oauth/callback/google", () => {
  const cb = (query: string, cookie?: string, origin = WWW) =>
    callback(new NextRequest(`${origin}/api/auth/oauth/callback/google?${query}`, { headers: cookie ? { cookie } : {} }));

  it("sends every failure back to the login page on the host the user is on", async () => {
    const missing = await cb("code=c&state=n:teacher");
    expect(missing.headers.get("location")).toBe(`${WWW}/login?error=oauth_missing`);

    const wrongState = await cb("code=c&state=n:teacher", "oauth_state=other");
    expect(wrongState.headers.get("location")).toBe(`${WWW}/login?error=oauth_invalid_state`);

    exchangeGoogleCode.mockRejectedValue(new Error("boom"));
    const failed = await cb("code=c&state=n:teacher", "oauth_state=n");
    expect(failed.headers.get("location")).toBe(`${WWW}/login?error=oauth_exchange_failed`);
  });

  it("exchanges the code with the same origin the sign-in started on", async () => {
    exchangeGoogleCode.mockRejectedValue(new Error("stop here"));

    await cb("code=c&state=n:teacher", "oauth_state=n");

    expect(exchangeGoogleCode).toHaveBeenCalledWith("c", WWW);
  });

  it("signs a returning teacher in on that host: the session cookies and the dashboard redirect are on the same origin", async () => {
    exchangeGoogleCode.mockResolvedValue({ sub: "g-1", email: "t@example.com", name: "T", picture: "" });
    oauthFind.mockResolvedValue({ userId: "user-1", user: { role: "TEACHER", studentProfile: null, teacherProfile: { onboardingComplete: true } } });

    const res = await cb("code=c&state=n:teacher", "oauth_state=n");

    expect(res.headers.get("location")).toBe(`${WWW}/teacher/dashboard`);
    expect(res.cookies.get("lm_teacher_access_token")?.value).toBe("access");
    expect(res.cookies.get("lm_teacher_refresh_token")?.value).toBe("refresh");
    expect(res.cookies.get("oauth_state")?.value).toBe("");
  });

  it("still works on the other host and on localhost", async () => {
    exchangeGoogleCode.mockResolvedValue({ sub: "g-1", email: "t@example.com", name: "T", picture: "" });
    oauthFind.mockResolvedValue({ userId: "user-1", user: { role: "TEACHER", studentProfile: null, teacherProfile: { onboardingComplete: true } } });

    for (const origin of [VERCEL, "http://localhost:3000"]) {
      const res = await cb("code=c&state=n:teacher", "oauth_state=n", origin);
      expect(res.headers.get("location")).toBe(`${origin}/teacher/dashboard`);
    }
  });
});
