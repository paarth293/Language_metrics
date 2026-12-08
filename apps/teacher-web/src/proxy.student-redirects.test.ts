import { NextRequest } from "next/server";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

/**
 * The redirect map for the student portal, one row per case. Every redirect the
 * proxy issues for a student route has an intentional reason and destination;
 * a change to any of them should have to change this table.
 */
const ORIGIN = "https://www.languagemetrics.in";

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let publicPem: string;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  publicPem = await exportSPKI(pair.publicKey);
  otherPrivateKey = (await generateKeyPair("RS256")).privateKey;
});

afterEach(() => vi.unstubAllEnvs());

interface TokenOptions {
  role?: string;
  emailVerified?: boolean;
  expiresIn?: string | number;
  audience?: string;
  key?: "real" | "other";
}

async function token({ role = "STUDENT", emailVerified = true, expiresIn = "15m", audience = "lm-teacher-web", key = "real" }: TokenOptions = {}) {
  return new SignJWT({ role, emailVerified })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject("user-1")
    .setIssuer("lm-auth")
    .setAudience(audience)
    .setExpirationTime(expiresIn)
    .sign(key === "real" ? privateKey : otherPrivateKey);
}

async function visit(path: string, cookies: Record<string, string> = {}, headers: Record<string, string> = {}) {
  vi.stubEnv("JWT_PUBLIC_KEY", publicPem);
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  const req = new NextRequest(`${ORIGIN}${path}`, { headers: { ...(cookie ? { cookie } : {}), ...headers } });
  return proxy(req);
}

const access = (value: string) => ({ lm_teacher_access_token: value });
const location = (res: Response) => res.headers.get("location");

describe("proxy redirect map: a guest on a student page", () => {
  it.each([
    "/student/dashboard",
    "/student/discover",
    "/student/teacher/22222222-2222-4222-8222-222222222222",
    "/student/live/5e551011-0000-4000-8000-000000000001",
    "/student/wallet",
  ])("%s goes to the student login with the destination kept", async (path) => {
    const res = await visit(path);
    expect(res.status).toBe(307);
    expect(location(res)).toBe(`${ORIGIN}/login/student?next=${encodeURIComponent(path)}`);
  });

  it("keeps the query string in the destination", async () => {
    const res = await visit("/student/discover?language=Japanese");
    expect(location(res)).toBe(`${ORIGIN}/login/student?next=${encodeURIComponent("/student/discover?language=Japanese")}`);
  });

  it("lets the guest reach the student login itself, so the entry point cannot loop", async () => {
    const res = await visit("/student/login");
    expect(res.status).toBe(200);
  });

  it.each(["/session/b0000011-0000-4000-8000-000000000001", "/live/5e551011-0000-4000-8000-000000000001"])(
    "%s, the shared pages, go to the generic login rather than a portal's",
    async (path) => {
      const res = await visit(path);
      expect(location(res)).toBe(`${ORIGIN}/login?next=${encodeURIComponent(path)}`);
    }
  );
});

describe("proxy redirect map: a signed-in student", () => {
  it.each([
    "/student/dashboard",
    "/student/classes",
    "/student/live/5e551011-0000-4000-8000-000000000001",
    "/live/5e551011-0000-4000-8000-000000000001",
    "/session/b0000011-0000-4000-8000-000000000001",
    "/profile",
    "/onboarding",
  ])("is let through to %s", async (path) => {
    const res = await visit(path, access(await token()));
    expect(res.status).toBe(200);
  });

  it.each(["/teacher/dashboard", "/teacher/sessions", "/teacher/students"])(
    "is sent from %s to their own dashboard, never into a teacher page",
    async (path) => {
      const res = await visit(path, access(await token()));
      expect(location(res)).toBe(`${ORIGIN}/student/dashboard`);
    }
  );

  it("is sent from /admin to the student dashboard", async () => {
    const res = await visit("/admin/dashboard", access(await token()));
    expect(location(res)).toBe(`${ORIGIN}/student/dashboard`);
  });

  it("is not trusted on a header the client set: identity comes from the verified token", async () => {
    const res = await visit("/student/discover", access(await token()), { "x-user-role": "ADMIN", "x-user-id": "attacker" });
    expect(res.headers.get("x-middleware-request-x-user-role")).toBe("STUDENT");
    expect(res.headers.get("x-middleware-request-x-user-id")).toBe("user-1");
  });
});

describe("proxy redirect map: a signed-in teacher on a student page", () => {
  it.each(["/student/dashboard", "/student/wallet", "/student/live/5e551011-0000-4000-8000-000000000001"])(
    "is sent from %s to the teacher dashboard",
    async (path) => {
      const res = await visit(path, access(await token({ role: "TEACHER" })));
      expect(location(res)).toBe(`${ORIGIN}/teacher/dashboard`);
    }
  );
});

describe("proxy redirect map: tokens that cannot be trusted", () => {
  it("sends an expired access token with a refresh cookie through silent-refresh, keeping the page", async () => {
    const res = await visit("/student/wallet", { ...access(await token({ expiresIn: -60 })), lm_teacher_refresh_token: "r" });
    expect(location(res)).toBe(`${ORIGIN}/api/auth/silent-refresh?next=${encodeURIComponent("/student/wallet")}`);
  });

  it("sends a missing access token with a refresh cookie through silent-refresh", async () => {
    const res = await visit("/student/wallet", { lm_teacher_refresh_token: "r" });
    expect(location(res)).toBe(`${ORIGIN}/api/auth/silent-refresh?next=${encodeURIComponent("/student/wallet")}`);
  });

  it.each([
    ["signed with a different key", { key: "other" as const }],
    ["for another audience", { audience: "someone-else" }],
    ["already expired", { expiresIn: -60 }],
  ])("a token %s with no refresh cookie goes to the student login and the cookie is cleared", async (_label, options) => {
    const res = await visit("/student/dashboard", access(await token(options)));
    expect(location(res)).toBe(`${ORIGIN}/login/student?next=${encodeURIComponent("/student/dashboard")}`);
    expect(res.headers.get("set-cookie") ?? "").toContain("lm_teacher_access_token=;");
  });

  it("a garbage token is treated the same way, not as a session", async () => {
    const res = await visit("/student/dashboard", access("not.a.jwt"));
    expect(location(res)).toBe(`${ORIGIN}/login/student?next=${encodeURIComponent("/student/dashboard")}`);
  });

  it("an unverified account without a refresh cookie goes to /verify-email, which is not protected, so it cannot loop", async () => {
    const res = await visit("/student/dashboard", access(await token({ emailVerified: false })));
    expect(location(res)).toBe(`${ORIGIN}/verify-email?next=${encodeURIComponent("/student/dashboard")}`);
    const verify = await visit("/verify-email", access(await token({ emailVerified: false })));
    expect(verify.status).toBe(200);
  });

  it("a role the portals do not serve is sent to /login, not to a portal", async () => {
    const res = await visit("/student/dashboard", access(await token({ role: "SOMETHING" })));
    expect(location(res)).toBe(`${ORIGIN}/login`);
  });
});
