import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { calculateInvoiceAmounts, generateInvoicePdfBuffer, invoicePaymentSummary, type InvoicePdfData } from "./invoice-pdf";
import { TRANSACTION_KIND_INFO, computeInvoiceTax } from "./invoice-tax-policy";
import type { InvoiceTransactionKind } from "./invoice-config";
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
    sellerWebsite: "www.languagemetrics.in",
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
    lineItems: over.lineItems ?? Array.from({ length: n }, (_, i) => ({
      description: n === 1 ? "Wallet Coin Top-up" : `Class Recording Access (Teacher ${i + 1})`,
      ...(n === 1 ? { detail: "152 Coins" } : {}),
      sacCode: "999293",
      quantity: 1,
      unitPricePaise: Math.round(tax.grossAmount / n),
      taxablePaise: Math.round(tax.grossAmount / n),
      taxPaise: Math.round(tax.taxAmount / n),
      totalPaise: Math.round(tax.totalAmount / n),
    })),
    tax: over.tax ?? tax,
  };
}

describe("invoice PDF renderer (reference design)", () => {
  it("renders an interstate GST invoice with every reference section, IGST and amount in words", async () => {
    const buf = await generateInvoicePdfBuffer(makeData());
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 1);
    expect(height).toBeCloseTo(841.89, 1);

    const text = await extractPdfText(buf);
    // Sections must appear in the reference order.
    const ordered = [
      "TAX INVOICE",
      "PAID",
      "Language Metrics Private Limited",
      "Email: billing@languagemetrics.in",
      "Website: www.languagemetrics.in",
      "PAN: ABCDE1234F",
      "GSTIN: 10ABCDE1234F1Z5",
      "Invoice Details",
      "Invoice No.: LM/2026-27/000142",
      "Date: 01 Dec 2026",
      "Order ID: coins_500_a1b2c3d4e5",
      "Payment: Paid",
      "Supply Details",
      "State: Maharashtra (27)",
      "Place of Supply: Maharashtra",
      "Payment Ref: cf_pay_8841207731",
      "BILL TO",
      "Aarav Sharma",
      "Email: aarav.sharma@example.test",
      "Address: Maharashtra, India",
      "ITEM & DESCRIPTION",
      "Description",
      "Qty",
      "Taxable",
      "Total",
      "Wallet Coin Top-up",
      "152 Coins",
      "SAC: 999293",
      "Subtotal",
      "\u20B9129.00",
      "IGST (18%)",
      "\u20B923.22",
      "Grand Total",
      "\u20B9152.22",
      "Payment Received",
      "Balance Due",
      "\u20B90.00",
      "Amount in Words",
      "Rupees One Hundred Fifty-Two and Twenty-Two Paise Only",
      "Notes",
      "Thank you for choosing Language Metrics! We appreciate your trust in our platform.",
      "Billing queries: billing@languagemetrics.in",
      "For Language Metrics Private Limited",
      "Authorized Signatory",
      "computer generated invoice",
    ];
    let from = 0;
    for (const expected of ordered) {
      const at = text.indexOf(expected, from);
      expect(at, `missing or out of order: "${expected}"`).toBeGreaterThanOrEqual(0);
      from = at;
    }
    // Content from the previous layout that the reference does not have.
    for (const gone of ["CGST", "SGST", "Ship To", "Due On Receipt", "DUE DATE", "Payment Made", "Rate"]) {
      expect(text, `unexpected "${gone}"`).not.toContain(gone);
    }
  });

  it("splits tax into CGST and SGST for intrastate supply, never showing IGST, and reconciles to the total", async () => {
    const data = makeData({ place: "Bihar" });
    const text = await extractPdfText(await generateInvoicePdfBuffer(data));
    expect(text).toContain("CGST (9%)");
    expect(text).toContain("SGST (9%)");
    expect(text).not.toContain("IGST");
    expect(data.tax.grossAmount + data.tax.taxAmount).toBe(data.tax.totalAmount);
    expect(data.tax.cgstAmount + data.tax.sgstAmount).toBe(data.tax.taxAmount);
    expect(text).toContain("\u20B9152.22");
  });

  it("omits tax rows for a zero-tax Bill of Supply", async () => {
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
    expect(text).toContain("US Dollars Twelve Only");
    expect(text).not.toContain("\u20B9");
  });

  it("derives Payment Received and Balance Due from the actual amount received", async () => {
    // Fully paid.
    const paid = await extractPdfText(await generateInvoicePdfBuffer(makeData({ amountReceivedPaise: 15_222 })));
    expect(paid).toContain("PAID");
    expect(paid).toContain("Payment: Paid");
    expect(paid).toContain("Balance Due\n\u20B90.00");

    // Short payment: balance is shown and the badge no longer claims PAID.
    const short = await extractPdfText(await generateInvoicePdfBuffer(makeData({ amountReceivedPaise: 10_000 })));
    expect(short).toContain("PAYMENT DUE");
    expect(short).toContain("Payment: Partially paid");
    expect(short).toContain("Payment Received\n\u20B9100.00");
    expect(short).toContain("Balance Due\n\u20B952.22");

    // Over-collection never produces a negative balance.
    const over = await extractPdfText(await generateInvoicePdfBuffer(makeData({ amountReceivedPaise: 20_000 })));
    expect(over).toContain("Balance Due\n\u20B90.00");
    expect(invoicePaymentSummary({ tax: makeData().tax, amountReceivedPaise: 20_000 })).toEqual({
      total: 15_222,
      received: 20_000,
      balance: 0,
    });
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

  it("paginates many line items, repeats the table header and keeps the totals block together", async () => {
    const buf = await generateInvoicePdfBuffer(makeData({ items: 40, amountPaise: 9_999_900 }));
    const pages = await extractPdfPageTexts(buf);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((p, i) => {
      expect(p).toContain("ITEM & DESCRIPTION");
      expect(p).toContain(`Page ${i + 1} of ${pages.length}`);
    });
    const totalsPages = pages.filter((p) => p.includes("Balance Due"));
    expect(totalsPages).toHaveLength(1);
    expect(totalsPages[0]).toContain("Authorized Signatory");
    expect(totalsPages[0]).toContain("Amount in Words");
    expect(totalsPages[0]).toContain("Rupees Ninety-Nine Thousand Nine Hundred Ninety-Nine Only");
    expect(pages.join("\n")).toContain("Class Recording Access (Teacher 40)");
  });

  it("never throws on emoji / non-Latin input and drops what the font cannot draw", async () => {
    const buf = await generateInvoicePdfBuffer(makeData({ payerName: "Aarav \uD83C\uDF93 Sharma \u2014 \u20B9Test \u0939\u093F" }));
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const text = await extractPdfText(buf);
    expect(text).toContain("Aarav Sharma \u2014 \u20B9Test");
  });

  it("renders all four transaction types with the exact taxable value, GST and total", async () => {
    const cases: Array<{ kind: InvoiceTransactionKind; paise: number; place: string; expect: string[] }> = [
      { kind: "COMPLETE_COURSE", paise: 118_000, place: "Maharashtra", expect: ["Complete Course Purchase", "\u20B91,000.00", "IGST (18%)", "\u20B9180.00", "\u20B91,180.00", "Rupees One Thousand One Hundred Eighty Only"] },
      { kind: "WALLET_TOPUP", paise: 10_000, place: "Maharashtra", expect: ["Wallet Coin Top-up", "\u20B984.75", "IGST (18%)", "\u20B915.25", "\u20B9100.00", "Rupees One Hundred Only"] },
      { kind: "DEMO_CLASS", paise: 10_000, place: "Maharashtra", expect: ["Demo Class", "\u20B984.75", "\u20B915.25", "\u20B9100.00"] },
      { kind: "HOURLY_CLASS", paise: 10_000, place: "Bihar", expect: ["Hourly Class", "\u20B984.75", "CGST (9%)", "\u20B97.62", "SGST (9%)", "\u20B97.63", "\u20B9100.00"] },
    ];
    for (const c of cases) {
      const { tax } = computeInvoiceTax({ kind: c.kind, collectedPaise: c.paise, gstRatePct: 18, configPricesTaxInclusive: true, sellerState: "Bihar", placeOfSupply: c.place });
      const data = makeData({
        place: c.place,
        tax,
        amountReceivedPaise: c.paise,
        lineItems: [{ description: TRANSACTION_KIND_INFO[c.kind].label, sacCode: "999293", quantity: 1, unitPricePaise: tax.grossAmount, taxablePaise: tax.grossAmount, taxPaise: tax.taxAmount, totalPaise: tax.totalAmount }],
      });
      const text = await extractPdfText(await generateInvoicePdfBuffer(data));
      for (const expected of c.expect) expect(text, `${c.kind}: missing "${expected}"`).toContain(expected);
      expect(text).toContain("Balance Due\n\u20B90.00");
    }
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
