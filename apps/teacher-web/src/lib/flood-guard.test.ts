// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIp } from "./client-ip";
import { hasOwnLimit, isFlooding } from "./flood-guard";

afterEach(() => vi.unstubAllEnvs());

const from = (headers: Record<string, string>) => clientIp({ headers: new Headers(headers) });

describe("clientIp", () => {
  it("ignores addresses a client put in front of the proxy's own entry", () => {
    vi.stubEnv("VERCEL", "");
    expect(from({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" })).toBe("203.0.113.7");
  });

  it("counts back the configured number of proxies", () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    expect(from({ "x-forwarded-for": "9.9.9.9, 203.0.113.7, 10.0.0.1" })).toBe("203.0.113.7");
  });

  it("uses the platform header on Vercel", () => {
    vi.stubEnv("VERCEL", "1");
    expect(from({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7" })).toBe("203.0.113.7");
  });

  it("copes with no address at all", () => {
    expect(from({})).toBe("unknown");
  });
});

describe("flood guard", () => {
  it("allows 1000 anonymous requests a minute from one address, then stops", () => {
    const results = Array.from({ length: 1_001 }, () => isFlooding({ ip: "198.51.100.1" }));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("counts signed-in students separately, so a college does not share one allowance", () => {
    // 200 students × 20 requests = 4000, all from one address.
    for (let student = 0; student < 200; student++) {
      for (let request = 0; request < 20; request++) {
        expect(isFlooding({ userId: `student-${student}` })).toBe(false);
      }
    }
  });

  it("still stops one signed-in account that floods", () => {
    const results = Array.from({ length: 305 }, () => isFlooding({ userId: "flooder" }));
    expect(results.filter(Boolean)).toHaveLength(5);
  });

  it("leaves the auth endpoints to their own limits", () => {
    for (const path of [
      "/api/auth/login",
      "/api/auth/register/student",
      "/api/auth/check-email",
      "/api/auth/send-registration-otp",
      "/api/auth/verify-registration-otp",
    ]) {
      expect(hasOwnLimit(path, "POST")).toBe(true);
    }
    expect(hasOwnLimit("/api/auth/verify-email", "POST")).toBe(true);
    expect(hasOwnLimit("/api/auth/verify-email", "GET")).toBe(false);
    expect(hasOwnLimit("/api/students/dashboard", "GET")).toBe(false);
  });
});
