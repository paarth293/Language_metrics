import { afterEach, describe, expect, it, vi } from "vitest";
import { sendInvoiceEmail } from "@repo/auth/invoice-email";
import { log } from "@repo/logger";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("shared @repo/auth/invoice-email (Zoho SMTP + Resend)", () => {
  const validPdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");

  const baseInput = {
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
  };

  it("sends PDF attachment via Zoho Mail SMTP with verified alias from address and never logs recipient email", async () => {
    vi.stubEnv("INVOICE_EMAIL_FROM", "Language Metrics <billing@languagemetrics.in>");
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const sendMailMock = vi.fn().mockResolvedValue({ messageId: "<smtp-msg-1@zoho.in>" });

    const res = await sendInvoiceEmail(baseInput, { smtp: { sendMail: sendMailMock } });

    expect(res).toEqual({ ok: true, provider: "zoho", messageId: "<smtp-msg-1@zoho.in>" });
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(sendMailMock.mock.calls[0]?.[0]).toMatchObject({
      from: "Language Metrics <billing@languagemetrics.in>",
      to: "secret-student@example.test",
      attachments: [
        expect.objectContaining({
          filename: "invoice-LM-2026-27-000010.pdf",
          contentType: "application/pdf",
        }),
      ],
    });
    expect(JSON.stringify(infoSpy.mock.calls)).not.toContain("secret-student@example.test");
  });

  it("sends PDF attachment via Resend fallback with bounded timeout and never logs recipient email", async () => {
    vi.stubEnv("INVOICE_EMAIL_FROM", "Language Metrics <billing@languagemetrics.in>");
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const sendMock = vi.fn().mockResolvedValue({ data: { id: "email_999" }, error: null });

    const res = await sendInvoiceEmail(baseInput, { resend: { emails: { send: sendMock } } });

    expect(res).toEqual({ ok: true, provider: "resend", messageId: "email_999" });
    expect(sendMock).toHaveBeenCalledTimes(1);
    const [payload, opts] = sendMock.mock.calls[0]!;
    expect(payload).toMatchObject({
      from: "Language Metrics <billing@languagemetrics.in>",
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
    vi.stubEnv("INVOICE_EMAIL_FROM", "billing@languagemetrics.in");
    const errSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    const badPdf = await sendInvoiceEmail({
      ...baseInput,
      pdfBuffer: Buffer.from("not-pdf"),
      pdfFilename: "bad.pdf",
    });
    expect(badPdf).toEqual({ ok: false, error: "Invalid PDF attachment buffer" });

    const apiFail = await sendInvoiceEmail(baseInput, {
      resend: {
        emails: {
          send: vi.fn().mockResolvedValue({ data: null, error: { message: "rate limited" } }),
        },
      },
    });
    expect(apiFail).toEqual({ ok: false, error: "rate limited" });
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain("secret-student@example.test");

    const bothFail = await sendInvoiceEmail(baseInput, {
      smtp: { sendMail: vi.fn().mockRejectedValue(new Error("553 Relaying disallowed")) },
      resend: {
        emails: {
          send: vi.fn().mockResolvedValue({ data: null, error: { message: "domain not verified" } }),
        },
      },
    });
    expect(bothFail).toEqual({
      ok: false,
      error: "Zoho SMTP: 553 Relaying disallowed | Resend: domain not verified",
    });
  });
});
