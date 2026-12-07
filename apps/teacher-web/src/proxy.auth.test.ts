import { NextRequest } from "next/server";
import * as jose from "jose";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

vi.mock("jose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jose")>();
  return {
    ...actual,
    importSPKI: vi.fn(actual.importSPKI),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("teacher-web proxy: auth, routing, and silent refresh", () => {
  it("passes through authenticated student accessing /student/discover", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(publicKey));
    const token = await new SignJWT({ role: "STUDENT", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("student-123")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(privateKey);

    const req = new NextRequest("https://www.languagemetrics.in/student/discover", {
      headers: { cookie: `lm_teacher_access_token=${token}` },
    });
    const res = await proxy(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-request-x-user-id")).toBe("student-123");
    expect(res.headers.get("x-middleware-request-x-user-role")).toBe("STUDENT");
  });

  it("redirects an unauthenticated student visitor to the student login with target path preserved", async () => {
    const req = new NextRequest("https://www.languagemetrics.in/student/discover?language=Spanish");
    const res = await proxy(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toContain("/login/student?next=%2Fstudent%2Fdiscover%3Flanguage%3DSpanish");
  });

  it("redirects an unauthenticated teacher visitor to the teacher login with target path preserved", async () => {
    const res = await proxy(new NextRequest("https://www.languagemetrics.in/teacher/dashboard"));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://www.languagemetrics.in/login/teacher?next=%2Fteacher%2Fdashboard"
    );
  });

  it("lets a guest reach the /teacher/login and /student/login entry points", async () => {
    for (const path of ["/teacher/login", "/student/login"]) {
      const res = await proxy(new NextRequest(`https://www.languagemetrics.in${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("requires a session for the shared classroom routes and sends guests to the generic login", async () => {
    for (const path of ["/live/abc-123", "/session/booking-1"]) {
      const res = await proxy(new NextRequest(`https://www.languagemetrics.in${path}`));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        `https://www.languagemetrics.in/login?next=${encodeURIComponent(path)}`
      );
    }
  });

  it("does not treat look-alike paths such as /teachers as protected", async () => {
    const res = await proxy(new NextRequest("https://www.languagemetrics.in/teachers"));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("redirects to /api/auth/silent-refresh when access token is missing but refresh token exists", async () => {
    const req = new NextRequest("https://www.languagemetrics.in/student/discover", {
      headers: { cookie: "lm_teacher_refresh_token=valid-mock-refresh-token" },
    });
    const res = await proxy(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toContain("/api/auth/silent-refresh?next=%2Fstudent%2Fdiscover");
  });

  it("redirects to /api/auth/silent-refresh when access token is expired but refresh token exists", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(publicKey));

    // Sign a token that expired 1 minute ago
    const expiredToken = await new SignJWT({ role: "STUDENT", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("student-123")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setIssuedAt(Math.floor(Date.now() / 1000) - 1000)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(privateKey);

    const req = new NextRequest("https://www.languagemetrics.in/student/discover", {
      headers: {
        cookie: `lm_teacher_access_token=${expiredToken}; lm_teacher_refresh_token=valid-mock-refresh-token`,
      },
    });
    const res = await proxy(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toContain("/api/auth/silent-refresh?next=%2Fstudent%2Fdiscover");
  });

  it("redirects student away from teacher dashboard to student dashboard (RBAC enforcement)", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(publicKey));
    const token = await new SignJWT({ role: "STUDENT", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("student-123")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(privateKey);

    const req = new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
      headers: { cookie: `lm_teacher_access_token=${token}` },
    });
    const res = await proxy(req);

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://www.languagemetrics.in/student/dashboard");
  });

  it("re-checks a token that says the email is unverified through silent-refresh instead of looping to /verify-email", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(publicKey));
    const token = await new SignJWT({ role: "TEACHER", emailVerified: false })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("teacher-1")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(privateKey);

    const withRefresh = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token}; lm_teacher_refresh_token=refresh` },
      })
    );
    expect(withRefresh.headers.get("location")).toContain("/api/auth/silent-refresh?next=%2Fteacher%2Fdashboard");

    const withoutRefresh = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token}` },
      })
    );
    expect(withoutRefresh.headers.get("location")).toContain("/verify-email?next=%2Fteacher%2Fdashboard");
  });

  it("reuses the cached imported CryptoKey across repeated requests with the same PEM", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(publicKey));

    const token = await new SignJWT({ role: "TEACHER", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("teacher-1")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(privateKey);

    vi.mocked(jose.importSPKI).mockClear();

    const first = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token}` },
      })
    );
    const second = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/schedule", {
        headers: { cookie: `lm_teacher_access_token=${token}` },
      })
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(jose.importSPKI).toHaveBeenCalledTimes(1);
  });

  it("re-imports when JWT_PUBLIC_KEY changes", async () => {
    const pair1 = await generateKeyPair("RS256");
    const pair2 = await generateKeyPair("RS256");

    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(pair1.publicKey));
    const token1 = await new SignJWT({ role: "TEACHER", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("teacher-1")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(pair1.privateKey);

    vi.mocked(jose.importSPKI).mockClear();

    const res1 = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token1}` },
      })
    );
    expect(res1.status).toBe(200);
    expect(jose.importSPKI).toHaveBeenCalledTimes(1);

    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(pair2.publicKey));
    const token2 = await new SignJWT({ role: "TEACHER", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("teacher-2")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(pair2.privateKey);

    const res2 = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token2}` },
      })
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get("x-middleware-request-x-user-id")).toBe("teacher-2");
    expect(jose.importSPKI).toHaveBeenCalledTimes(2);

    // Old token signed with previous key must now fail verification
    const staleRes = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token1}` },
      })
    );
    expect(staleRes.status).toBe(307);
    expect(staleRes.headers.get("location")).toContain("/login");
  });

  it("clears a failed importSPKI promise so a later request can retry and succeed", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    vi.stubEnv("JWT_PUBLIC_KEY", await exportSPKI(publicKey));
    const token = await new SignJWT({ role: "TEACHER", emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("teacher-retry")
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setExpirationTime("15m")
      .sign(privateKey);

    vi.mocked(jose.importSPKI).mockClear();
    vi.mocked(jose.importSPKI).mockRejectedValueOnce(new Error("transient SPKI error"));

    const failed = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token}` },
      })
    );
    expect(failed.status).toBe(307);
    expect(failed.headers.get("location")).toContain("/login");

    const retried = await proxy(
      new NextRequest("https://www.languagemetrics.in/teacher/dashboard", {
        headers: { cookie: `lm_teacher_access_token=${token}` },
      })
    );
    expect(retried.status).toBe(200);
    expect(retried.headers.get("x-middleware-request-x-user-id")).toBe("teacher-retry");
    expect(jose.importSPKI).toHaveBeenCalledTimes(2);
  });
});
