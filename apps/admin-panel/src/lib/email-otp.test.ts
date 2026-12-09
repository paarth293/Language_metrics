import { beforeEach, describe, expect, it, vi } from "vitest";

const { send, rate } = vi.hoisted(() => ({ send: vi.fn(), rate: vi.fn() }));

vi.mock("@repo/auth/plain-email", () => ({ sendPlainEmail: send }));
vi.mock("./rate-limit", () => ({ rateLimit: rate }));
vi.mock("@repo/logger", () => ({ log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { issueEmailOtp, verifyEmailOtp } from "./email-otp";

const USER = "user-1";
const sentCode = () => /\b(\d{6})\b/.exec(send.mock.calls.at(-1)![0].text)![1];

beforeEach(() => {
  vi.unstubAllEnvs();
  delete process.env.REDIS_URL;
  send.mockReset().mockResolvedValue({ ok: true, provider: "zoho" });
  rate.mockReset().mockResolvedValue({ ok: true, retryAfterMs: 0 });
});

describe("email sign-in codes", () => {
  it("emails a 6-digit code to the admin and accepts it once", async () => {
    expect(await issueEmailOtp(USER, "boss@example.com")).toEqual({ ok: true });
    expect(send.mock.calls[0][0].to).toBe("boss@example.com");
    const code = sentCode();
    expect(await verifyEmailOtp(USER, code)).toBe(true);
    expect(await verifyEmailOtp(USER, code)).toBe(false);
  });

  it("rejects a wrong code and burns the code after 5 wrong guesses", async () => {
    await issueEmailOtp(USER, "boss@example.com");
    const code = sentCode();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect(await verifyEmailOtp(USER, wrong)).toBe(false);
    expect(await verifyEmailOtp(USER, code)).toBe(false);
  });

  it("rejects malformed input and users with no pending code", async () => {
    expect(await verifyEmailOtp(USER, "abc")).toBe(false);
    expect(await verifyEmailOtp("nobody", "123456")).toBe(false);
  });

  it("does not issue when rate limited", async () => {
    rate.mockResolvedValue({ ok: false, retryAfterMs: 1000 });
    expect(await issueEmailOtp(USER, "boss@example.com")).toEqual({ ok: false, error: expect.stringContaining("Too many") });
    expect(send).not.toHaveBeenCalled();
  });

  it("discards the code when the email cannot be sent", async () => {
    send.mockResolvedValue({ ok: false, error: "smtp down" });
    const result = await issueEmailOtp(USER, "boss@example.com");
    expect(result.ok).toBe(false);
    expect(await verifyEmailOtp(USER, "123456")).toBe(false);
  });

  it("refuses to issue in production without Redis", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await issueEmailOtp(USER, "boss@example.com")).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
