// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A code must never be reported as sent when it was not, and retrying must not
// send it twice. No real provider is contacted.
const state = vi.hoisted(() => ({
  smtp: vi.fn(),
  resend: vi.fn(),
}));

vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: state.smtp }) } }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: state.resend };
  },
}));

const OK = { data: { id: "email-1" }, error: null };
const failure = (statusCode: number | null, name = "application_error") => ({
  data: null,
  error: { statusCode, name, message: "nope" },
});
const smtpError = (extra: Record<string, unknown>) => Object.assign(new Error("smtp failed"), extra);
const message = { to: "a@example.test", subject: "Code", html: "<p>123456</p>" };

async function send() {
  const { sendMail } = await import("./zoho-mailer");
  return sendMail(message);
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ZOHO_SMTP_HOST", "smtp.example.test");
  vi.stubEnv("ZOHO_EMAIL", "sender@example.test");
  vi.stubEnv("ZOHO_APP_PASSWORD", "app-password");
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_DELIVERY_MODE", "");
  vi.stubEnv("VERCEL_ENV", "");
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("sendMail", () => {
  it("uses Zoho and stops when it accepts", async () => {
    state.smtp.mockResolvedValue({});
    await send();
    expect(state.smtp).toHaveBeenCalledTimes(1);
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("throws in production when every provider refuses", async () => {
    state.smtp.mockRejectedValue(smtpError({ responseCode: 550 }));
    state.resend.mockResolvedValue(failure(403, "validation_error"));
    await expect(send()).rejects.toThrow("No email provider accepted the message.");
  });

  it("throws in production when no provider is configured", async () => {
    vi.stubEnv("ZOHO_SMTP_HOST", "");
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(send()).rejects.toThrow("No email provider accepted the message.");
  });

  it("retries a temporary Zoho refusal once", async () => {
    state.smtp.mockRejectedValueOnce(smtpError({ responseCode: 451 })).mockResolvedValue({});
    await send();
    expect(state.smtp).toHaveBeenCalledTimes(2);
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("goes straight to Resend after a permanent refusal", async () => {
    state.smtp.mockRejectedValue(smtpError({ code: "EAUTH", responseCode: 535 }));
    state.resend.mockResolvedValue(OK);
    await send();
    expect(state.smtp).toHaveBeenCalledTimes(1);
    expect(state.resend).toHaveBeenCalledTimes(1);
  });

  it("does not send again when Zoho may already have the message", async () => {
    state.smtp.mockRejectedValue(smtpError({ code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" }));
    state.resend.mockResolvedValue(OK);
    await expect(send()).rejects.toThrow();
    expect(state.smtp).toHaveBeenCalledTimes(1);
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("retries a Resend server error with the same idempotency key", async () => {
    vi.stubEnv("ZOHO_SMTP_HOST", "");
    state.resend.mockResolvedValueOnce(failure(500)).mockResolvedValue(OK);
    await send();
    expect(state.resend).toHaveBeenCalledTimes(2);
    const [first, second] = state.resend.mock.calls.map((call) => call[1].idempotencyKey);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it("does not retry a used-up Resend quota", async () => {
    vi.stubEnv("ZOHO_SMTP_HOST", "");
    state.resend.mockResolvedValue(failure(429, "daily_quota_exceeded"));
    await expect(send()).rejects.toThrow();
    expect(state.resend).toHaveBeenCalledTimes(1);
  });

  it("gives up when the overall time allowed has passed", async () => {
    vi.stubEnv("EMAIL_SEND_TIMEOUT_MS", "100");
    state.smtp.mockReturnValue(new Promise(() => {}));
    const started = Date.now();
    await expect(send()).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("mock mode sends nothing", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "mock");
    await send();
    expect(state.smtp).not.toHaveBeenCalled();
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("mock-fail mode simulates an outage", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "mock-fail");
    await expect(send()).rejects.toThrow();
  });

  it("ignores mock mode on a Vercel production deployment", async () => {
    vi.stubEnv("EMAIL_DELIVERY_MODE", "mock");
    vi.stubEnv("VERCEL_ENV", "production");
    state.smtp.mockResolvedValue({});
    await send();
    expect(state.smtp).toHaveBeenCalledTimes(1);
  });
});
