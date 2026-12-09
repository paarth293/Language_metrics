import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { generatePayoutReceiptPdf, getPayoutReceiptIssuer, type PayoutReceiptData } from "./payout-receipt-pdf";

const data: PayoutReceiptData = {
  receiptNumber: "LMR/2026-27/000001",
  issuedAt: new Date("2026-12-09T10:00:00Z"),
  payoutReference: "LMP-2026-000001",
  teacherName: "Asha Verma",
  teacherId: "11111111-1111-4111-8111-111111111111",
  teacherEmail: "asha@example.com",
  amount: 400,
  methodLabel: "Bank transfer",
  destinationMasked: "HDFC Bank XXXXXXXX9012",
  utr: "HDFCR52026120900123",
  paidAt: new Date("2026-12-09T09:30:00Z"),
  issuer: { name: "Language Metrics", address: "1 Example Street, Bengaluru, Karnataka", email: "accounts@example.com", phone: null, website: "www.languagemetrics.in" },
};

describe("teacher payout receipt PDF", () => {
  it("produces a one-page, valid PDF", async () => {
    const pdf = await generatePayoutReceiptPdf(data);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const doc = await PDFDocument.load(pdf);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe("Teacher Payout Receipt LMR/2026-27/000001");
  });

  it("identifies itself as a payout receipt, not a tax invoice", async () => {
    const doc = await PDFDocument.load(await generatePayoutReceiptPdf(data));
    expect(doc.getSubject()).toMatch(/Not a GST tax invoice/);
    expect(doc.getTitle()).not.toMatch(/invoice/i);
  });

  it("copes with a long name, a long address and no optional issuer details", async () => {
    const pdf = await generatePayoutReceiptPdf({
      ...data,
      teacherName: "A".repeat(10) + " " + "Venkatasubramanian ".repeat(6),
      issuer: { name: "Language Metrics", address: "Street ".repeat(40), email: null, phone: null, website: null },
    });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });

  it("renders text the font cannot draw (emoji, other scripts) without throwing", async () => {
    const pdf = await generatePayoutReceiptPdf({ ...data, teacherName: "Asha 😀 वर्मा" });
    expect(pdf.length).toBeGreaterThan(1000);
  });
});

describe("getPayoutReceiptIssuer", () => {
  it("reads the invoice seller settings and falls back sensibly", () => {
    expect(getPayoutReceiptIssuer({ INVOICE_SELLER_NAME: "Acme Ltd", INVOICE_SELLER_ADDRESS: "Road 1", INVOICE_EMAIL_FROM: "a@b.co" })).toEqual({
      name: "Acme Ltd", address: "Road 1", email: "a@b.co", phone: null, website: "www.languagemetrics.in",
    });
    expect(getPayoutReceiptIssuer({}).name).toBe("Language Metrics");
  });
});
