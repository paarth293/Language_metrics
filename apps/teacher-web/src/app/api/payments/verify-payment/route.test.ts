import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class CashfreeError extends Error {
    constructor(message: string, public status: number) {
      super(message);
    }
  }
  class PaymentError extends CashfreeError {}
  return {
    CashfreeError,
    PaymentError,
    requireAuth: vi.fn(),
    verifyCoinPayment: vi.fn(),
    ensureInvoice: vi.fn(),
  };
});
const { PaymentError } = mocks;

vi.mock("@repo/live-classes", () => ({
  CashfreeError: mocks.CashfreeError,
  PaymentError: mocks.PaymentError,
  verifyCoinPayment: mocks.verifyCoinPayment,
  ensureInvoiceForPayment: mocks.ensureInvoice,
}));
vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@repo/logger/ops-alert", () => ({ withServerErrorAlerts: (_scope: string, fn: unknown) => fn }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => void fn() }));

import { POST } from "./route";

const post = (body: string) =>
  POST(new Request("http://localhost/api/payments/verify-payment", { method: "POST", body }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: "student-1", role: "STUDENT" } });
  mocks.verifyCoinPayment.mockResolvedValue({ paymentId: "pay-1" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/payments/verify-payment", () => {
  it("asks for a STUDENT and returns the auth error untouched otherwise", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await post("{}")).toBe(denied);
    expect(mocks.requireAuth).toHaveBeenCalledWith(expect.anything(), "STUDENT");
    expect(mocks.verifyCoinPayment).not.toHaveBeenCalled();
  });

  it("verifies the order with the signed-in student's id, never one from the body", async () => {
    const res = await post(JSON.stringify({ orderId: "order-1", userId: "someone-else" }));
    expect(res.status).toBe(200);
    expect(mocks.verifyCoinPayment).toHaveBeenCalledWith("student-1", "order-1");
  });

  it.each(["null", "42", '"text"', "[]", "{}"])(
    "hands a body of %s to verification as a missing order, so it is a 400 and not a 500",
    async (body) => {
      mocks.verifyCoinPayment.mockImplementation(async (_user: string, orderId: unknown) => {
        if (typeof orderId !== "string" || !orderId) throw new PaymentError("Missing payment details", 400);
        return { paymentId: null };
      });
      const res = await post(body);
      expect(res.status).toBe(400);
    }
  );

  it("answers 400 for a body that is not JSON", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect(mocks.verifyCoinPayment).not.toHaveBeenCalled();
  });

  it("passes the gateway's status through, for example 409 while a payment is pending", async () => {
    mocks.verifyCoinPayment.mockRejectedValue(new PaymentError("Payment is awaiting confirmation.", 409));
    const res = await post(JSON.stringify({ orderId: "order-1" }));
    expect(res.status).toBe(409);
  });

  it("reports an unexpected failure as 500 without leaking the cause", async () => {
    mocks.verifyCoinPayment.mockRejectedValue(new Error("connection string postgres://secret"));
    const res = await post(JSON.stringify({ orderId: "order-1" }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});
