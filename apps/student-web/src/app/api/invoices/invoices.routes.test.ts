import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  requireMobileAuth: vi.fn(),
  rateLimitRedis: vi.fn(),
  getUserInvoices: vi.fn(),
  getUserInvoiceDownload: vi.fn(),
  getInvoiceSignedUrl: vi.fn(),
  verifyCoinPayment: vi.fn(),
  handleCashfreeWebhook: vi.fn(),
  verifyCashfreeWebhook: vi.fn(),
  webhookTimestampFresh: vi.fn(),
  ensureInvoiceForPayment: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}));

vi.mock("next/server", async (importActual) => {
  const actual = await importActual<typeof import("next/server")>();
  return {
    ...actual,
    after: (cb: () => unknown) => {
      mocks.afterCallbacks.push(cb);
      return cb();
    },
  };
});

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/auth-mobile", () => ({ requireMobileAuth: mocks.requireMobileAuth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitRedis: mocks.rateLimitRedis }));
vi.mock("@repo/live-classes", () => ({
  getUserInvoices: mocks.getUserInvoices,
  getUserInvoiceDownload: mocks.getUserInvoiceDownload,
  getInvoiceSignedUrl: mocks.getInvoiceSignedUrl,
  verifyCoinPayment: mocks.verifyCoinPayment,
  handleCashfreeWebhook: mocks.handleCashfreeWebhook,
  verifyCashfreeWebhook: mocks.verifyCashfreeWebhook,
  webhookTimestampFresh: mocks.webhookTimestampFresh,
  ensureInvoiceForPayment: mocks.ensureInvoiceForPayment,
  CashfreeError: class extends Error { status = 400; },
  PaymentError: class extends Error { status = 400; },
}));

const VALID_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.afterCallbacks.length = 0;
  mocks.rateLimitRedis.mockResolvedValue(false);
  mocks.ensureInvoiceForPayment.mockResolvedValue({ status: "skipped", reason: "invoicing_disabled" });
});

describe("student-web & mobile v1 invoice API routes", () => {
  it("web /api/invoices requires auth and lists only caller invoices", async () => {
    const { GET } = await import("./route");

    mocks.requireAuth.mockResolvedValueOnce({
      error: NextResponse.json({ message: "Unauthorized" }, { status: 401 }),
    });
    const unauth = await GET(new Request("http://localhost/api/invoices"));
    expect(unauth.status).toBe(401);

    mocks.requireAuth.mockResolvedValueOnce({ user: { sub: "student-1", role: "STUDENT" } });
    mocks.getUserInvoices.mockResolvedValueOnce([{ id: VALID_ID, invoiceNumber: "LM/2026-27/000001" }]);
    const ok = await GET(new Request("http://localhost/api/invoices"));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ invoices: [{ id: VALID_ID, invoiceNumber: "LM/2026-27/000001" }] });
    expect(mocks.getUserInvoices).toHaveBeenCalledWith("student-1");
  });

  it("web /api/invoices/[id]/download enforces ownership (403/404) and streams private PDF", async () => {
    const { GET } = await import("./[id]/download/route");
    mocks.requireAuth.mockResolvedValue({ user: { sub: "student-1", role: "STUDENT" } });

    const badId = await GET(new Request("http://localhost/api/invoices/not-a-uuid/download"), {
      params: Promise.resolve({ id: "not-a-uuid" }),
    });
    expect(badId.status).toBe(400);

    mocks.getUserInvoiceDownload.mockResolvedValueOnce({ kind: "forbidden" });
    const forbidden = await GET(new Request(`http://localhost/api/invoices/${VALID_ID}/download`), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(forbidden.status).toBe(403);

    mocks.getUserInvoiceDownload.mockResolvedValueOnce({
      kind: "ok",
      filename: "invoice-LM-2026-27-000001.pdf",
      pdfBuffer: Buffer.from("%PDF-1.7\n"),
    });
    const ok = await GET(new Request(`http://localhost/api/invoices/${VALID_ID}/download`), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("application/pdf");
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
  });

  it("mobile /api/v1/invoices & download verify Bearer token and signed URL mode", async () => {
    const listRoute = await import("../v1/invoices/route");
    const dlRoute = await import("../v1/invoices/[id]/download/route");

    mocks.requireMobileAuth.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }),
    });
    const unauth = await listRoute.GET(new NextRequest("http://localhost/api/v1/invoices"));
    expect(unauth.status).toBe(401);

    mocks.requireMobileAuth.mockResolvedValue({ ok: true, user: { id: "mob-1", role: "STUDENT", emailVerified: true } });
    mocks.getInvoiceSignedUrl.mockResolvedValueOnce({
      kind: "ok",
      url: "https://signed.example.test/invoice.pdf",
      invoiceNumber: "LM/2026-27/000005",
    });
    const signedRes = await dlRoute.GET(
      new NextRequest(`http://localhost/api/v1/invoices/${VALID_ID}/download?mode=url`),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    expect(signedRes.status).toBe(200);
    expect(await signedRes.json()).toEqual({
      url: "https://signed.example.test/invoice.pdf",
      invoiceNumber: "LM/2026-27/000005",
      expiresInSeconds: 120,
    });
    expect(mocks.getInvoiceSignedUrl).toHaveBeenCalledWith(VALID_ID, { userId: "mob-1", expiresInSeconds: 120 });
  });

  it("Cashfree webhook and verify routes trigger ensureInvoiceForPayment without blocking settlement", async () => {
    const webhook = await import("../webhooks/cashfree/route");
    const verify = await import("../payments/verify-payment/route");

    mocks.verifyCashfreeWebhook.mockReturnValue(true);
    mocks.webhookTimestampFresh.mockReturnValue(true);
    mocks.handleCashfreeWebhook.mockResolvedValue({ paymentId: "pay-123" });

    const whRes = await webhook.POST(
      new Request("http://localhost/api/webhooks/cashfree", {
        method: "POST",
        headers: { "x-webhook-signature": "sig", "x-webhook-timestamp": String(Date.now()) },
        body: JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK" }),
      }),
    );
    expect(whRes.status).toBe(200);
    expect(mocks.ensureInvoiceForPayment).toHaveBeenCalledWith("pay-123");

    mocks.requireAuth.mockResolvedValue({ user: { sub: "student-1", role: "STUDENT" } });
    mocks.verifyCoinPayment.mockResolvedValue({ paymentId: "pay-456" });
    const verRes = await verify.POST(
      new Request("http://localhost/api/payments/verify-payment", {
        method: "POST",
        body: JSON.stringify({ orderId: "coins_500_x" }),
      }),
    );
    expect(verRes.status).toBe(200);
    expect(mocks.ensureInvoiceForPayment).toHaveBeenCalledWith("pay-456");
    expect(mocks.afterCallbacks.length).toBeGreaterThanOrEqual(2);
    for (const cb of mocks.afterCallbacks) {
      expect(cb()).toBeInstanceOf(Promise);
    }
  });
});
