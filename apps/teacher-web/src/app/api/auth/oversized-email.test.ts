// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetInMemoryLimits } from "@/lib/auth-limits";
import { POST as forgotSend } from "./forgot-password/send-otp/route";
import { POST as forgotVerify } from "./forgot-password/verify-otp/route";
import { POST as login } from "./login/route";
import { POST as registerStudent } from "./register/student/route";
import { POST as resend } from "./resend-verification/route";
import { POST as sendOtp } from "./send-otp/route";
import { POST as sendRegistrationOtp } from "./send-registration-otp/route";
import { POST as verifyRegistrationOtp } from "./verify-registration-otp/route";

// Rate limits and lockouts are keyed by email address, so an unbounded
// "address" would let anyone write megabyte keys into Redis. Every route must
// refuse it before it gets that far.

const database = vi.hoisted(() => ({ touched: vi.fn() }));

vi.mock("@/lib/db", () => {
  const query = async () => {
    database.touched();
    return null;
  };
  return { db: { user: { findUnique: query }, adminUser: { findUnique: query } } };
});
vi.mock("@/lib/redis-client", () => ({ getRedisClient: () => null }));
vi.mock("@/lib/redis-session", () => ({ storeRefreshSession: async () => {} }));
vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access",
  signRefreshToken: async () => "refresh",
  signResetSessionToken: async () => "reset",
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));

const HUGE = `${"a".repeat(100_000)}@example.test`;
/** One character over the longest address that can exist. */
const JUST_OVER = `${"a".repeat(64)}@${"b".repeat(185)}.test`;

const post = (body: unknown) =>
  new NextRequest("http://localhost/api/auth/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const routes: Array<[string, (email: string) => Promise<Response>]> = [
  ["forgot-password/send-otp", (email) => forgotSend(post({ email }))],
  ["forgot-password/verify-otp", (email) => forgotVerify(post({ email, otp: "123456" }))],
  ["resend-verification", (email) => resend(post({ email }))],
  ["send-otp", (email) => sendOtp(post({ email }))],
  ["send-registration-otp", (email) => sendRegistrationOtp(post({ email }))],
  ["verify-registration-otp", (email) => verifyRegistrationOtp(post({ email, otp: "123456" }))],
  ["login", (email) => login(post({ email, password: "Password123!" }))],
  [
    "register/student",
    (email) =>
      registerStudent(
        post({ name: "Test", email, password: "Password123!", dateOfBirth: "2000-01-01", languageToLearn: "Spanish" })
      ),
  ],
];

beforeEach(() => {
  database.touched.mockClear();
  resetInMemoryLimits();
});

describe.each(routes)("%s", (_name, call) => {
  it.each([
    ["a very long email", HUGE],
    ["an email one character too long", JUST_OVER],
  ])("refuses %s before using it", async (_label, email) => {
    const res = await call(email);

    expect(res.status).toBe(400);
    expect(database.touched).not.toHaveBeenCalled();
  });
});
