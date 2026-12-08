import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { calculateInvoiceAmounts, generateInvoicePdfBuffer, type InvoicePdfData } from "./invoice-pdf";
import { amountInWords, formatInvoiceDate, formatMinorAmount, formatMoney, formatStateWithCode, gstStateCode } from "./invoice-format";
import { extractPdfPageTexts, extractPdfText } from "./invoice-pdf.test-utils";

function makeData(over: Partial<InvoicePdfData> & { amountPaise?: number; place?: string; items?: number; gstRate?: number } = {}): InvoicePdfData {
  const place = over.place ?? "Maharashtra";
  const rate = over.gstRate ?? 18;
  const tax = calculateInvoiceAmounts({
    amountPaise: over.amountPaise ?? 15_222,
    gstRatePct: rate,
    taxInclusive: true,
    sellerState: "Bihar",
    placeOfSupply: place,
  });
  const n = over.items ?? 1;
  return {
    invoiceNumber: "LM/2026-27/000142",
    issuedAt: new Date("2026-12-01T05:30:00Z"),
    orderId: "coins_500_a1b2c3d4e5",
    gatewayPaymentId: "cf_pay_8841207731",
    currency: "INR",
    status: "ISSUED",
    sellerName: "Language Metrics Private Limited",
    sellerGstin: "10ABCDE1234F1Z5",
    sellerPan: "ABCDE1234F",
    sellerPhone: "+91 98765 43210",
    sellerEmail: "billing@languagemetrics.in",
    sellerAddress: "Ram Dham Mandir, Bagaha, West Champaran, Bihar 845101",
    sellerState: "Bihar",
    sacCode: "999293",
    gstRatePct: rate,
    payerName: "Aarav Sharma",
    payerEmail: "aarav.sharma@example.test",
    payerRole: "STUDENT",
    payerState: place,
    placeOfSupply: place,
    placeOfSupplySource: "USER_PROFILE",
    customerGstin: null,
    ...over,
    lineItems: Array.from({ length: n }, (_, i) => ({
      description: n === 1 ? "Wallet Coin Top-up (152 Coins)" : `Class Recording Access (Teacher ${i + 1})`,
      sacCode: "999293",
      quantity: 1,
      unitPricePaise: Math.round(tax.grossAmount / n),
      taxablePaise: Math.round(tax.grossAmount / n),
      taxPaise: Math.round(tax.taxAmount / n),
      totalPaise: Math.round(tax.totalAmount / n),
    })),
    tax,
  };
}

describe("invoice PDF renderer (reference design)", () => {
  it("renders an interstate GST invoice with IGST, ₹ totals and amount in words", async () => {
    const buf = await generateInvoicePdfBuffer(makeData());
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 1);
    expect(height).toBeCloseTo(841.89, 1);

    const text = await extractPdfText(buf);
    for (const expected of [
      "TAX INVOICE",
      "Language Metrics Private Limited",
      "GSTIN: 10ABCDE1234F1Z5",
      "LM/2026-27/000142",
      "01 Dec 2026",
      "Due On Receipt",
      "coins_500_a1b2c3d4e5",
      "cf_pay_8841207731",
      "Maharashtra (27)",
      "Bill To",
      "Ship To",
      "Item & Description",
      "Wallet Coin Top-up (152 Coins)",
      "SAC: 999293",
      "IGST (18%)",
      "129.00",
      "23.22",
      "\u20B9152.22",
      "Payment Made",
      "(-) 152.22",
      "Balance Due",
      "\u20B90.00",
      "Rupees One Hundred Fifty-Two and Twenty-Two Paise Only",
      "Authorized Signatory",
      "computer generated invoice",
    ]) {
      expect(text, `missing "${expected}"`).toContain(expected);
    }
    expect(text).not.toContain("CGST");
  });

  it("splits tax into CGST and SGST for intrastate supply and reconciles to the total", async () => {
    const data = makeData({ place: "Bihar" });
    const text = await extractPdfText(await generateInvoicePdfBuffer(data));
    expect(text).toContain("CGST (9%)");
    expect(text).toContain("SGST (9%)");
    expect(text).not.toContain("IGST");
    expect(data.tax.grossAmount + data.tax.taxAmount).toBe(data.tax.totalAmount);
    expect(data.tax.cgstAmount + data.tax.sgstAmount).toBe(data.tax.taxAmount);
    expect(text).toContain("\u20B9152.22");
  });

  it("omits tax columns for a zero-tax Bill of Supply", async () => {
    const data = makeData({ gstRate: 0, sellerGstin: null });
    const text = await extractPdfText(await generateInvoicePdfBuffer(data));
    expect(text).toContain("BILL OF SUPPLY");
    expect(text).not.toMatch(/IGST|CGST|SGST/);
    expect(text).toContain("GSTIN: Unregistered / Exempt");
    expect(text).toContain("\u20B9152.22");
  });

  it("shows the real transaction currency for non-INR invoices", async () => {
    const text = await extractPdfText(await generateInvoicePdfBuffer(makeData({ currency: "USD", amountPaise: 1200 })));
    expect(text).toContain("USD 12.00");
    expect(text).toContain("Rate (USD)");
    expect(text).toContain("US Dollars Twelve Only");
    expect(text).not.toContain("\u20B9");
  });

  it("keeps long names, emails and addresses inside the page without dropping text", async () => {
    const longEmail = "venkata.subramanya.lakshminarasimha.rajagopalan.iyengar@very-long-example-domain.test";
    const buf = await generateInvoicePdfBuffer(
      makeData({
        payerName: "Dr. Venkata Subramanya Lakshminarasimha Rajagopalan Iyengar-Chattopadhyay of Greater Hyderabad",
        payerEmail: longEmail,
        customerGstin: "36AAACL1234F1Z9",
        sellerAddress: "Plot 42, Third Floor, Language Metrics Towers, Opposite Ram Dham Mandir, Station Road, Bagaha, West Champaran District, Bihar 845101",
      }),
    );
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(1);
    const flat = (await extractPdfText(buf)).replace(/\s+/g, "");
    expect(flat).toContain(longEmail);
    expect(flat).toContain("GSTIN:36AAACL1234F1Z9");
    expect(flat).toContain("Chattopadhyay");
  });

  it("paginates many line items, repeats the table header and keeps totals together", async () => {
    const buf = await generateInvoicePdfBuffer(makeData({ items: 40, amountPaise: 9_999_900 }));
    const pages = await extractPdfPageTexts(buf);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((p, i) => {
      expect(p).toContain("Item & Description");
      expect(p).toContain(`Page ${i + 1} of ${pages.length}`);
    });
    const totalsPages = pages.filter((p) => p.includes("Balance Due"));
    expect(totalsPages).toHaveLength(1);
    expect(totalsPages[0]).toContain("Authorized Signatory");
    expect(totalsPages[0]).toContain("Rupees Ninety-Nine Thousand Nine Hundred Ninety-Nine Only");
    expect(pages.join("\n")).toContain("Class Recording Access (Teacher 40)");
  });

  it("never throws on emoji / non-Latin input and drops what the font cannot draw", async () => {
    const buf = await generateInvoicePdfBuffer(makeData({ payerName: "Aarav \uD83C\uDF93 Sharma \u2014 \u20B9Test \u0939\u093F" }));
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const text = await extractPdfText(buf);
    expect(text).toContain("Aarav Sharma \u2014 \u20B9Test");
  });
});

describe("invoice formatting helpers", () => {
  it("formats money with Indian grouping for INR and ISO codes otherwise", () => {
    expect(formatMinorAmount(12_345_678_99, "INR")).toBe("1,23,45,678.99");
    expect(formatMoney(15_222, "INR")).toBe("\u20B9152.22");
    expect(formatMoney(1200, "USD")).toBe("USD 12.00");
    expect(formatMoney(5000, "JPY")).toBe("JPY 5,000");
    expect(formatMoney(12_345, "KWD")).toBe("KWD 12.345");
  });

  it("writes amounts in words", () => {
    expect(amountInWords(15_222, "INR")).toBe("Rupees One Hundred Fifty-Two and Twenty-Two Paise Only");
    expect(amountInWords(10_000, "INR")).toBe("Rupees One Hundred Only");
    expect(amountInWords(0, "INR")).toBe("Rupees Zero Only");
    expect(amountInWords(1_00_00_000_00, "INR")).toBe("Rupees One Crore Only");
    expect(amountInWords(2_50_000_00, "INR")).toBe("Rupees Two Lakh Fifty Thousand Only");
    expect(amountInWords(123_456_789_00, "USD")).toBe(
      "US Dollars One Hundred Twenty-Three Million Four Hundred Fifty-Six Thousand Seven Hundred Eighty-Nine Only",
    );
    expect(amountInWords(1250, "CHF")).toBe("CHF Twelve and 50/100 Only");
  });

  it("maps Indian states and aliases to GST codes", () => {
    expect(gstStateCode("Bihar")).toBe("10");
    expect(gstStateCode("  tamil   nadu ")).toBe("33");
    expect(gstStateCode("Orissa")).toBe("21");
    expect(gstStateCode("NCT of Delhi")).toBe("07");
    expect(gstStateCode("Atlantis")).toBeNull();
    expect(formatStateWithCode("Karnataka")).toBe("Karnataka (29)");
    expect(formatStateWithCode("Ontario")).toBe("Ontario");
  });

  it("formats the invoice date in IST", () => {
    expect(formatInvoiceDate(new Date("2026-12-01T05:30:00Z"))).toBe("01 Dec 2026");
    expect(formatInvoiceDate(new Date("2026-03-31T18:30:00Z"))).toBe("01 Apr 2026");
  });
});
