import { afterEach, describe, expect, it, vi } from "vitest";
import { sendInvoiceEmail } from "@repo/auth/invoice-email";
import { log } from "@repo/logger";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("shared @repo/auth/invoice-email Resend helper", () => {
  const validPdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");

  it("sends PDF attachment with bounded timeout and never logs recipient email", async () => {
    vi.stubEnv("INVOICE_EMAIL_FROM", "Language Metrics <invoices@languagemetrics.in>");
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const sendMock = vi.fn().mockResolvedValue({ data: { id: "email_999" }, error: null });

    const res = await sendInvoiceEmail(
      {
        to: "secret-student@example.test",
        recipientName: "Aarav",
        invoiceNumber: "LM/2026-27/000010",
        orderId: "coins_500_abc",
        issuedDateText: "10 Jun 2026",
        totalFormatted: "INR 500.00",
        description: "Wallet Coin Top-up (500 Coins)",
        sellerName: "Language Metrics Pvt Ltd",
        pdfBuffer: validPdf,
        pdfFilename: "invoice-LM-2026-27-000010.pdf",
      },
      { resend: { emails: { send: sendMock } } },
    );

    expect(res).toEqual({ ok: true, messageId: "email_999" });
    expect(sendMock).toHaveBeenCalledTimes(1);
    const [payload, opts] = sendMock.mock.calls[0]!;
    expect(payload).toMatchObject({
      from: "Language Metrics <invoices@languagemetrics.in>",
      to: "secret-student@example.test",
      attachments: [
        expect.objectContaining({
          filename: "invoice-LM-2026-27-000010.pdf",
          contentType: "application/pdf",
        }),
      ],
    });
    expect(opts).toHaveProperty("signal");
    expect(JSON.stringify(infoSpy.mock.calls)).not.toContain("secret-student@example.test");
  });

  it("handles Resend { data, error } response and invalid PDF buffers cleanly", async () => {
    vi.stubEnv("INVOICE_EMAIL_FROM", "invoices@languagemetrics.in");
    const errSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    const badPdf = await sendInvoiceEmail({
      to: "user@example.test",
      recipientName: "User",
      invoiceNumber: "LM/2026-27/000011",
      orderId: "ord_11",
      issuedDateText: "10 Jun 2026",
      totalFormatted: "INR 100.00",
      description: "Coins",
      sellerName: "Seller",
      pdfBuffer: Buffer.from("not-pdf"),
      pdfFilename: "bad.pdf",
    });
    expect(badPdf).toEqual({ ok: false, error: "Invalid PDF attachment buffer" });

    const apiFail = await sendInvoiceEmail(
      {
        to: "user@example.test",
        recipientName: "User",
        invoiceNumber: "LM/2026-27/000012",
        orderId: "ord_12",
        issuedDateText: "10 Jun 2026",
        totalFormatted: "INR 100.00",
        description: "Coins",
        sellerName: "Seller",
        pdfBuffer: validPdf,
        pdfFilename: "ok.pdf",
      },
      {
        resend: {
          emails: {
            send: vi.fn().mockResolvedValue({ data: null, error: { message: "rate limited" } }),
          },
        },
      },
    );
    expect(apiFail).toEqual({ ok: false, error: "rate limited" });
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain("user@example.test");
  });
});
