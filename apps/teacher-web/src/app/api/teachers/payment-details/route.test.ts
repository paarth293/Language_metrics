import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class PaymentDetailsError extends Error {
    constructor(message: string, readonly code: string) {
      super(message);
    }
  }
  return {
    PaymentDetailsError,
    requireAuth: vi.fn(),
    rateLimitRedis: vi.fn(),
    getView: vi.fn(),
    submit: vi.fn(),
    validate: vi.fn(),
  };
});

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitRedis: mocks.rateLimitRedis }));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn() }) }));
vi.mock("@repo/live-classes", () => ({
  PaymentDetailsError: mocks.PaymentDetailsError,
  getPaymentDetailsView: mocks.getView,
  submitPaymentDetails: mocks.submit,
  validatePaymentDetails: mocks.validate,
}));

import { GET, PUT } from "./route";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const put = (body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) =>
  PUT(new Request("https://t.test/api/teachers/payment-details", { method: "PUT", headers, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER } });
  mocks.rateLimitRedis.mockResolvedValue(false);
  mocks.validate.mockReturnValue({ ok: true, data: { preferredMethod: "UPI", upiId: "asha@okhdfc" } });
  mocks.submit.mockResolvedValue({ view: { status: "PENDING_VERIFICATION", upiIdMasked: "as****@okhdfc" }, changed: true });
  mocks.getView.mockResolvedValue({ status: "VERIFIED", accountNumberMasked: "XXXXXXXX6789" });
});

describe("/api/teachers/payment-details", () => {
  it("requires a signed-in teacher", async () => {
    mocks.requireAuth.mockResolvedValue({ error: new Response(null, { status: 401 }) });
    expect((await GET(new Request("https://t.test/x"))).status).toBe(401);
    expect((await put({})).status).toBe(401);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("GET returns only the signed-in teacher's own masked view, never cached", async () => {
    const res = await GET(new Request("https://t.test/x"));
    expect(mocks.getView).toHaveBeenCalledWith(TEACHER);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(JSON.stringify(await res.json())).not.toMatch(/\d{9,}/);
  });

  it("PUT takes the teacher from the session, ignoring any id in the body", async () => {
    const res = await put({ teacherId: "99999999-9999-4999-8999-999999999999", preferredMethod: "UPI", upi: { upiId: "asha@okhdfc" } });
    expect(res.status).toBe(200);
    expect(mocks.submit).toHaveBeenCalledWith(TEACHER, { preferredMethod: "UPI", upiId: "asha@okhdfc" });
  });

  it("PUT returns field errors with 422 and saves nothing", async () => {
    mocks.validate.mockReturnValue({ ok: false, errors: { "bank.ifsc": "IFSC is 11 characters" } });
    const res = await put({ preferredMethod: "BANK_TRANSFER" });
    expect(res.status).toBe(422);
    expect((await res.json()).errors).toEqual({ "bank.ifsc": "IFSC is 11 characters" });
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("PUT refuses non-JSON bodies and is rate limited", async () => {
    expect((await put({}, { "content-type": "text/plain" })).status).toBe(415);
    mocks.rateLimitRedis.mockResolvedValue(true);
    expect((await put({})).status).toBe(429);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("reports missing encryption configuration as 503, not a stack trace", async () => {
    mocks.submit.mockRejectedValue(new mocks.PaymentDetailsError("Saving payment details is not available right now.", "NOT_CONFIGURED"));
    const res = await put({});
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toMatch(/KEY|stack/i);
  });
});
