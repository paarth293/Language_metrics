import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiAdmin: vi.fn(),
  rateLimit: vi.fn(),
  auditLog: vi.fn(),
  getAdminInvoiceDownload: vi.fn(),
  getInvoiceSignedUrl: vi.fn(),
  retryInvoiceById: vi.fn(),
  ensureInvoiceForPayment: vi.fn(),
  processPendingInvoices: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({ requireApiAdmin: mocks.requireApiAdmin }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("@/lib/audit", () => ({ auditLog: mocks.auditLog }));
vi.mock("@repo/live-classes", () => ({
  getAdminInvoiceDownload: mocks.getAdminInvoiceDownload,
  getInvoiceSignedUrl: mocks.getInvoiceSignedUrl,
  retryInvoiceById: mocks.retryInvoiceById,
  ensureInvoiceForPayment: mocks.ensureInvoiceForPayment,
  processPendingInvoices: mocks.processPendingInvoices,
}));

const VALID_ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  mocks.auditLog.mockResolvedValue(undefined);
});

describe("admin-panel invoice routes", () => {
  it("rejects unauthorized or unpermitted admins (401/403) and rejects cross-origin POSTs", async () => {
    const dl = await import("./[id]/download/route");
    const resend = await import("./[id]/resend/route");

    mocks.requireApiAdmin.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ message: "Forbidden" }, { status: 403 }),
    });
    const forbidden = await dl.GET(new Request(`http://localhost/api/admin/invoices/${VALID_ID}/download`), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(forbidden.status).toBe(403);
    expect(mocks.requireApiAdmin).toHaveBeenCalledWith(expect.anything(), "invoices:manage");

    const crossOrigin = await resend.POST(
      new Request(`https://admin.example.test/api/admin/invoices/${VALID_ID}/resend`, {
        method: "POST",
        headers: { origin: "https://evil.example.test", host: "admin.example.test" },
      }),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    expect(crossOrigin.status).toBe(403);
  });

  it("downloads PDF, resends email with audit log, and triggers payment invoice generation", async () => {
    const dl = await import("./[id]/download/route");
    const resend = await import("./[id]/resend/route");
    const gen = await import("../payments/[orderId]/invoice/route");

    mocks.requireApiAdmin.mockResolvedValue({
      ok: true,
      admin: { id: "admin-1", email: "fin@languagemetrics.in" },
    });

    mocks.getAdminInvoiceDownload.mockResolvedValueOnce({
      kind: "ok",
      filename: "invoice-LM-2026-27-000001.pdf",
      pdfBuffer: Buffer.from("%PDF-1.7\n"),
    });
    const pdfRes = await dl.GET(new Request(`http://localhost/api/admin/invoices/${VALID_ID}/download`), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");

    mocks.retryInvoiceById.mockResolvedValueOnce({
      status: "ready",
      invoiceId: VALID_ID,
      invoiceNumber: "LM/2026-27/000001",
      invoiceStatus: "ISSUED",
      emailStatus: "SENT",
      pdfGenerated: false,
      emailSentNow: true,
    });
    const resendRes = await resend.POST(
      new Request(`http://localhost/api/admin/invoices/${VALID_ID}/resend`, { method: "POST" }),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    expect(resendRes.status).toBe(200);
    expect(mocks.retryInvoiceById).toHaveBeenCalledWith(VALID_ID, { forceResendEmail: true });
    expect(mocks.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ adminId: "admin-1" }),
      "INVOICE_EMAIL_RESENT",
      VALID_ID,
      expect.objectContaining({ invoiceNumber: "LM/2026-27/000001" }),
    );

    mocks.ensureInvoiceForPayment.mockResolvedValueOnce({
      status: "ready",
      invoiceId: VALID_ID,
      invoiceNumber: "LM/2026-27/000002",
      invoiceStatus: "ISSUED",
      emailStatus: "SENT",
      pdfGenerated: true,
      emailSentNow: true,
    });
    const genRes = await gen.POST(
      new Request(`http://localhost/api/admin/payments/${VALID_ID}/invoice`, { method: "POST" }),
      { params: Promise.resolve({ orderId: VALID_ID }) },
    );
    expect(genRes.status).toBe(200);
    expect(mocks.ensureInvoiceForPayment).toHaveBeenCalledWith(VALID_ID);
  });
});
