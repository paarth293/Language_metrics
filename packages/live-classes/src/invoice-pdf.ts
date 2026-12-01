/**
 * GST Tax Invoice / Bill of Supply calculations and pure-TS pdf-lib PDF renderer.
 *
 * Uses WinAnsi-safe StandardFonts (Helvetica / HelveticaBold) so PDF generation
 * works identically on Windows, Linux, and Vercel serverless without external
 * font asset loading.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export interface InvoiceLineItem {
  description: string;
  sacCode: string;
  quantity: number;
  unitPricePaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}

export interface InvoiceTaxBreakdown {
  grossAmount: number;
  taxAmount: number;
  totalAmount: number;
  cgstPct: number;
  sgstPct: number;
  igstPct: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  intraState: boolean;
}

export interface InvoicePdfData {
  invoiceNumber: string;
  issuedAt: Date;
  orderId: string;
  gatewayPaymentId: string | null;
  currency: string;
  status: string;
  sellerName: string;
  sellerGstin: string | null;
  sellerAddress: string;
  sellerState: string;
  sacCode: string;
  gstRatePct: number;
  payerName: string;
  payerEmail: string | null;
  payerRole: string | null;
  payerState: string | null;
  placeOfSupply: string;
  placeOfSupplySource: string;
  customerGstin: string | null;
  lineItems: InvoiceLineItem[];
  tax: InvoiceTaxBreakdown;
}

function normalizeStateName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Pure GST tax & CGST/SGST vs IGST breakdown in integer paise.
 *
 * When `taxInclusive` is true, `amountPaise` equals total paid and GST is
 * extracted from it so `grossAmount + taxAmount === amountPaise`.
 */
export function calculateInvoiceAmounts(input: {
  amountPaise: number;
  gstRatePct: number;
  taxInclusive: boolean;
  sellerState: string;
  placeOfSupply: string;
}): InvoiceTaxBreakdown {
  const intraState = normalizeStateName(input.sellerState) === normalizeStateName(input.placeOfSupply);
  const rate = Math.max(0, Math.round(input.gstRatePct));

  let grossAmount = input.amountPaise;
  let taxAmount = 0;
  let totalAmount = input.amountPaise;

  if (rate > 0) {
    if (input.taxInclusive) {
      taxAmount = Math.round((input.amountPaise * rate) / (100 + rate));
      grossAmount = input.amountPaise - taxAmount;
      totalAmount = input.amountPaise;
    } else {
      grossAmount = input.amountPaise;
      taxAmount = Math.round((input.amountPaise * rate) / 100);
      totalAmount = grossAmount + taxAmount;
    }
  }

  let cgstPct = 0;
  let sgstPct = 0;
  let igstPct = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (rate > 0) {
    if (intraState) {
      cgstPct = Math.floor(rate / 2);
      sgstPct = rate - cgstPct;
      cgstAmount = Math.floor(taxAmount / 2);
      sgstAmount = taxAmount - cgstAmount;
    } else {
      igstPct = rate;
      igstAmount = taxAmount;
    }
  }

  return {
    grossAmount,
    taxAmount,
    totalAmount,
    cgstPct,
    sgstPct,
    igstPct,
    cgstAmount,
    sgstAmount,
    igstAmount,
    intraState,
  };
}

export function formatPaise(paise: number, currency = "INR"): string {
  const rupees = (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${rupees}`;
}

export function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

/** Sanitizes strings so pdf-lib WinAnsi StandardFonts never throw on Unicode symbols/emojis. */
export function sanitizeWinAnsi(value: string): string {
  return value
    .replaceAll("\u20B9", "INR ")
    .replaceAll("\u2018", "'")
    .replaceAll("\u2019", "'")
    .replaceAll("\u201C", '"')
    .replaceAll("\u201D", '"')
    .replaceAll("\u2013", "-")
    .replaceAll("\u2014", "-")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replace(/[^\x20-\x7E\n\u00A0-\u00FF]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function wrapLines(text: string, maxWidth: number, font: PDFFont, fontSize: number): string[] {
  const paragraphs = sanitizeWinAnsi(text).split("\n");
  const out: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(" ").filter(Boolean);
    if (words.length === 0) continue;
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) out.push(current);
        current = word;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

/** Renders an A4 Tax Invoice / Bill of Supply PDF and returns raw bytes starting with `%PDF-`. */
export async function generateInvoicePdfBuffer(data: InvoicePdfData): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Invoice ${sanitizeWinAnsi(data.invoiceNumber)}`);
  pdfDoc.setSubject(`Payment Invoice for Order ${sanitizeWinAnsi(data.orderId)}`);
  pdfDoc.setCreator(sanitizeWinAnsi(data.sellerName));
  pdfDoc.setProducer("Language Metrics Invoice Service");

  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const margin = 44;
  const contentWidth = width - margin * 2;

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.38, 0.42, 0.48);
  const border = rgb(0.84, 0.87, 0.91);
  const accent = rgb(0.24, 0.28, 0.72);
  const softBg = rgb(0.96, 0.97, 0.99);

  const isTaxInvoice = data.gstRatePct > 0 || Boolean(data.sellerGstin);
  const docTitle = isTaxInvoice ? "TAX INVOICE" : "BILL OF SUPPLY";

  let y = height - 48;

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb> } = {},
  ) => {
    page.drawText(sanitizeWinAnsi(text), {
      x,
      y: yPos,
      font: opts.font ?? fontRegular,
      size: opts.size ?? 9.5,
      color: opts.color ?? ink,
    });
  };

  const drawRight = (
    text: string,
    rightX: number,
    yPos: number,
    opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb> } = {},
  ) => {
    const clean = sanitizeWinAnsi(text);
    const font = opts.font ?? fontRegular;
    const size = opts.size ?? 9.5;
    const w = font.widthOfTextAtSize(clean, size);
    page.drawText(clean, {
      x: rightX - w,
      y: yPos,
      font,
      size,
      color: opts.color ?? ink,
    });
  };

  // Header band
  drawText(data.sellerName.toUpperCase(), margin, y, { font: fontBold, size: 15, color: accent });
  drawRight(docTitle, width - margin, y, { font: fontBold, size: 15, color: ink });
  y -= 18;

  drawText(
    data.sellerGstin ? `GSTIN: ${data.sellerGstin}` : "GSTIN: Unregistered / Exempt",
    margin,
    y,
    { size: 9, color: muted },
  );
  drawRight(`Invoice No: ${data.invoiceNumber}`, width - margin, y, { font: fontBold, size: 10, color: ink });
  y -= 14;

  drawText(`Seller State: ${data.sellerState}`, margin, y, { size: 9, color: muted });
  drawRight(`Issue Date: ${formatIstDate(data.issuedAt)} (IST)`, width - margin, y, { size: 9, color: muted });
  y -= 14;

  drawRight(`Order ID: ${data.orderId}`, width - margin, y, { size: 9, color: muted });
  if (data.gatewayPaymentId) {
    drawText(`Payment Ref: ${data.gatewayPaymentId}`, margin, y, { size: 9, color: muted });
  }
  y -= 14;

  drawRight(`Status: ${data.status}`, width - margin, y, { font: fontBold, size: 9, color: accent });
  y -= 12;

  page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1, color: border });
  y -= 20;

  // Seller & Billed To two-column section
  const colWidth = (contentWidth - 20) / 2;
  const rightColX = margin + colWidth + 20;
  let leftY = y;
  let rightY = y;

  drawText("FROM (SUPPLIER)", margin, leftY, { font: fontBold, size: 8.5, color: muted });
  drawText("BILLED TO (RECIPIENT)", rightColX, rightY, { font: fontBold, size: 8.5, color: muted });
  leftY -= 14;
  rightY -= 14;

  drawText(data.sellerName, margin, leftY, { font: fontBold, size: 10 });
  drawText(data.payerName || "Customer", rightColX, rightY, { font: fontBold, size: 10 });
  leftY -= 13;
  rightY -= 13;

  for (const line of wrapLines(data.sellerAddress, colWidth, fontRegular, 9)) {
    drawText(line, margin, leftY, { size: 9, color: muted });
    leftY -= 12;
  }
  drawText(`State: ${data.sellerState} | SAC: ${data.sacCode}`, margin, leftY, { size: 9, color: muted });
  leftY -= 12;

  if (data.payerEmail) {
    drawText(`Email: ${data.payerEmail}`, rightColX, rightY, { size: 9, color: muted });
    rightY -= 12;
  }
  if (data.payerRole) {
    drawText(`Account Type: ${data.payerRole}`, rightColX, rightY, { size: 9, color: muted });
    rightY -= 12;
  }
  drawText(
    `Place of Supply: ${data.placeOfSupply}${data.placeOfSupplySource === "DEFAULT_FALLBACK" ? " (Default)" : ""}`,
    rightColX,
    rightY,
    { size: 9, color: muted },
  );
  rightY -= 12;
  if (data.customerGstin) {
    drawText(`Customer GSTIN: ${data.customerGstin}`, rightColX, rightY, { size: 9, color: muted });
    rightY -= 12;
  }

  y = Math.min(leftY, rightY) - 18;

  // Line items table header
  page.drawRectangle({
    x: margin,
    y: y - 6,
    width: contentWidth,
    height: 22,
    color: softBg,
    borderColor: border,
    borderWidth: 0.75,
  });

  const colDescX = margin + 8;
  const colSacX = margin + 235;
  const colQtyX = margin + 295;
  const colTaxableRight = margin + 390;
  const colGstRight = margin + 435;
  const colTotalRight = width - margin - 8;

  drawText("Description", colDescX, y + 1, { font: fontBold, size: 8.5, color: ink });
  drawText("SAC", colSacX, y + 1, { font: fontBold, size: 8.5, color: ink });
  drawText("Qty", colQtyX, y + 1, { font: fontBold, size: 8.5, color: ink });
  drawRight("Taxable", colTaxableRight, y + 1, { font: fontBold, size: 8.5, color: ink });
  drawRight("GST%", colGstRight, y + 1, { font: fontBold, size: 8.5, color: ink });
  drawRight("Amount", colTotalRight, y + 1, { font: fontBold, size: 8.5, color: ink });
  y -= 24;

  for (const item of data.lineItems) {
    const descLines = wrapLines(item.description, 215, fontRegular, 9.5);
    const firstY = y;
    for (const line of descLines) {
      drawText(line, colDescX, y, { size: 9.5 });
      y -= 13;
    }
    drawText(item.sacCode, colSacX, firstY, { size: 9, color: muted });
    drawText(String(item.quantity), colQtyX, firstY, { size: 9 });
    drawRight(formatPaise(item.taxablePaise, data.currency), colTaxableRight, firstY, { size: 9 });
    drawRight(`${data.gstRatePct}%`, colGstRight, firstY, { size: 9 });
    drawRight(formatPaise(item.totalPaise, data.currency), colTotalRight, firstY, { font: fontBold, size: 9 });

    y -= 6;
    page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: border });
    y -= 16;
  }

  // Tax summary box
  y -= 6;
  const boxWidth = 250;
  const boxX = width - margin - boxWidth;
  const summaryRows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: "Taxable Value", value: formatPaise(data.tax.grossAmount, data.currency) },
  ];

  if (data.tax.intraState) {
    summaryRows.push({
      label: `CGST (${data.tax.cgstPct}%)`,
      value: formatPaise(data.tax.cgstAmount, data.currency),
    });
    summaryRows.push({
      label: `SGST (${data.tax.sgstPct}%)`,
      value: formatPaise(data.tax.sgstAmount, data.currency),
    });
  } else {
    summaryRows.push({
      label: `IGST (${data.tax.igstPct}%)`,
      value: formatPaise(data.tax.igstAmount, data.currency),
    });
  }

  summaryRows.push({ label: "Total Tax", value: formatPaise(data.tax.taxAmount, data.currency) });
  summaryRows.push({ label: "Grand Total", value: formatPaise(data.tax.totalAmount, data.currency), bold: true });

  const boxHeight = summaryRows.length * 18 + 16;
  page.drawRectangle({
    x: boxX,
    y: y - boxHeight + 14,
    width: boxWidth,
    height: boxHeight,
    color: softBg,
    borderColor: border,
    borderWidth: 0.75,
  });

  for (const row of summaryRows) {
    drawText(row.label, boxX + 12, y - 2, {
      font: row.bold ? fontBold : fontRegular,
      size: row.bold ? 10.5 : 9,
      color: row.bold ? ink : muted,
    });
    drawRight(row.value, width - margin - 12, y - 2, {
      font: row.bold ? fontBold : fontRegular,
      size: row.bold ? 10.5 : 9,
      color: row.bold ? accent : ink,
    });
    y -= 18;
  }

  // Footer note
  const footerY = 58;
  page.drawLine({ start: { x: margin, y: footerY + 18 }, end: { x: width - margin, y: footerY + 18 }, thickness: 0.5, color: border });
  drawText(
    "This is a computer-generated invoice and does not require a physical signature.",
    margin,
    footerY,
    { size: 8.5, color: muted },
  );
  drawText(
    `Issued by ${data.sellerName} | Reference: ${data.invoiceNumber}`,
    margin,
    footerY - 12,
    { size: 8.5, color: muted },
  );

  const bytes = await pdfDoc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}
