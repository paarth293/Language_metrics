/**
 * GST Tax Invoice / Bill of Supply calculations and pure-TS pdf-lib PDF renderer.
 *
 * The layout follows the approved reference invoice design (see
 * `invoice-pdf-layout` notes in the renderer). Text is set in an embedded Noto
 * Sans subset (inlined in `invoice-assets.ts`), so the rupee sign and other
 * currency symbols render correctly, and all text stays selectable/searchable.
 * No filesystem or network access is needed, so output is identical on
 * Windows, Linux and Vercel serverless.
 */

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { invoiceAssets } from "./invoice-assets";
import {
  amountInWords,
  formatInvoiceDate,
  formatMoney,
  formatStateWithCode,
  gstStateCode,
} from "./invoice-format";

export interface InvoiceLineItem {
  description: string;
  /** Secondary line under the description, e.g. "152 Coins". Absent on historical invoices. */
  detail?: string;
  /** Transaction kind / pricing method this line was taxed under (recorded for audit). */
  kind?: string;
  pricingMethod?: string;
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
  /** Optional header details; omitted from the PDF when not configured. */
  sellerPan?: string | null;
  sellerPhone?: string | null;
  sellerEmail?: string | null;
  sellerWebsite?: string | null;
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
  /**
   * Amount actually received for this invoice, in minor units. Defaults to the
   * invoice total (a settled payment). Balance Due = total - received, never below 0.
   */
  amountReceivedPaise?: number;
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
// ---------------------------------------------------------------------------
// Renderer — A4 portrait tax invoice, reference layout (top to bottom):
//   header (logo | TAX INVOICE + PAID) -> seller details -> Invoice Details /
//   Supply Details -> BILL TO -> ITEM & DESCRIPTION (Description | Qty |
//   Taxable | Total) -> Subtotal, GST, Grand Total, Payment Received, Balance
//   Due -> Amount in Words -> Notes -> "For <seller>" / Authorized Signatory.
// Hairline separators only; the page frame, fonts and footer are unchanged.
// ---------------------------------------------------------------------------

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const FRAME_MARGIN = 28;
const FX = FRAME_MARGIN;
const FW = PAGE_W - FRAME_MARGIN * 2;
const FRAME_TOP = PAGE_H - FRAME_MARGIN;
const FRAME_BOTTOM = FRAME_MARGIN;
const FOOTER_H = 26;
const CONTENT_BOTTOM = FRAME_BOTTOM + FOOTER_H;
const PAD = 16;

const COLORS = {
  ink: rgb(0.07, 0.07, 0.07),
  muted: rgb(0.38, 0.38, 0.38),
  line: rgb(0.66, 0.66, 0.66),
  red: rgb(0.8, 0.1, 0.1),
  paidText: rgb(0.09, 0.45, 0.2),
  paidFill: rgb(0.86, 0.96, 0.88),
};

type Color = ReturnType<typeof rgb>;

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

/** Replaces characters the embedded font cannot draw (emoji, CJK...) so rendering never throws. */
function makeSanitizer(fonts: Fonts) {
  const supported = new Set(fonts.regular.getCharacterSet());
  return (value: string): string => {
    let out = "";
    for (const ch of value.normalize("NFC")) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp === 10) out += "\n";
      else if (cp < 32 || cp === 127 || (cp >= 0x200b && cp <= 0x200f) || cp === 0xfe0f) out += " ";
      else if (supported.has(cp)) out += ch;
      else if (/\p{L}/u.test(ch)) out += "?";
      // other unsupported symbols (emoji, pictographs) are dropped
    }
    return out.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
  };
}

/** Amount received and balance, derived once so the header badge, summary and words agree. */
export function invoicePaymentSummary(data: Pick<InvoicePdfData, "tax" | "amountReceivedPaise">) {
  const total = data.tax.totalAmount;
  const received = Math.max(0, data.amountReceivedPaise ?? total);
  return { total, received, balance: Math.max(0, total - received) };
}

export async function generateInvoicePdfBuffer(data: InvoicePdfData): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const fonts: Fonts = {
    regular: await pdfDoc.embedFont(invoiceAssets.fontRegular(), { subset: true }),
    bold: await pdfDoc.embedFont(invoiceAssets.fontBold(), { subset: true }),
  };
  const logo = await pdfDoc.embedJpg(invoiceAssets.logoJpeg());
  const clean = makeSanitizer(fonts);

  pdfDoc.setTitle(`Invoice ${clean(data.invoiceNumber)}`);
  pdfDoc.setSubject(`Payment Invoice for Order ${clean(data.orderId)}`);
  pdfDoc.setCreator(clean(data.sellerName));
  pdfDoc.setProducer("Language Metrics Invoice Service");
  pdfDoc.setCreationDate(data.issuedAt);
  pdfDoc.setModificationDate(data.issuedAt);

  const currency = (data.currency || "INR").toUpperCase();
  const isTaxInvoice = data.gstRatePct > 0 || Boolean(data.sellerGstin);
  const docTitle = isTaxInvoice ? "TAX INVOICE" : "BILL OF SUPPLY";
  const summary = invoicePaymentSummary(data);
  const money = (minor: number) => formatMoney(minor, currency);

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = FRAME_TOP;

  // ----- drawing primitives ------------------------------------------------
  const widthOf = (value: string, font: PDFFont, size: number) => font.widthOfTextAtSize(value, size);
  const left = FX + PAD;
  const right = FX + FW - PAD;
  const innerW = right - left;

  const text = (value: string, x: number, yy: number, font: PDFFont, size: number, color: Color = COLORS.ink) => {
    const v = clean(value).replaceAll("\n", " ");
    if (v) page.drawText(v, { x, y: yy, font, size, color });
  };
  const textRight = (value: string, rightX: number, yy: number, font: PDFFont, size: number, color?: Color) => {
    const v = clean(value).replaceAll("\n", " ");
    text(v, rightX - widthOf(v, font, size), yy, font, size, color);
  };
  const hline = (yy: number, thickness = 0.6) =>
    page.drawLine({ start: { x: FX, y: yy }, end: { x: FX + FW, y: yy }, thickness, color: COLORS.line });
  /** Separator inset to the content margins (used inside the table and summary). */
  const innerLine = (yy: number, thickness = 0.5) =>
    page.drawLine({ start: { x: left, y: yy }, end: { x: right, y: yy }, thickness, color: COLORS.line });

  /** Word-wraps to `maxW`, hard-breaking unbroken strings (long emails / IDs). */
  const wrap = (value: string, maxW: number, font: PDFFont, size: number): string[] => {
    const out: string[] = [];
    for (const para of clean(value).split("\n")) {
      let current = "";
      for (let word of para.split(" ").filter(Boolean)) {
        while (widthOf(word, font, size) > maxW && word.length > 1) {
          let n = word.length;
          while (n > 1 && widthOf(word.slice(0, n), font, size) > maxW) n--;
          if (current) {
            out.push(current);
            current = "";
          }
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        if (!word) continue;
        const candidate = current ? `${current} ${word}` : word;
        if (widthOf(candidate, font, size) <= maxW) current = candidate;
        else {
          if (current) out.push(current);
          current = word;
        }
      }
      if (current) out.push(current);
    }
    return out.length > 0 ? out : [""];
  };

  const newPage = () => {
    page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    page.drawRectangle({
      x: FX,
      y: FRAME_BOTTOM,
      width: FW,
      height: FRAME_TOP - FRAME_BOTTOM,
      borderColor: COLORS.line,
      borderWidth: 0.9,
    });
    y = FRAME_TOP;
  };

  // ----- header: logo | TAX INVOICE + PAID, then seller details --------------
  const drawHeader = () => {
    const logoW = 58;
    const logoH = logoW * (logo.height / logo.width);
    const top = y - PAD;
    page.drawImage(logo, { x: left, y: top - logoH, width: logoW, height: logoH });

    const titleSize = 15;
    textRight(docTitle, right, top - titleSize + 2, fonts.bold, titleSize);

    const paid = summary.balance === 0;
    const badge = paid ? "PAID" : "PAYMENT DUE";
    const badgeSize = 6.5;
    const badgeW = widthOf(badge, fonts.bold, badgeSize) + 12;
    const badgeY = top - titleSize - 14;
    page.drawRectangle({
      x: right - badgeW,
      y: badgeY,
      width: badgeW,
      height: 11,
      color: paid ? COLORS.paidFill : rgb(1, 1, 1),
      borderColor: paid ? COLORS.paidFill : COLORS.red,
      borderWidth: 0.6,
    });
    text(badge, right - badgeW + 6, badgeY + 3.2, fonts.bold, badgeSize, paid ? COLORS.paidText : COLORS.red);

    y = top - logoH - 10;

    const lines: Array<{ t: string; font: PDFFont; size: number; gap: number }> = [];
    for (const l of wrap(data.sellerName, innerW, fonts.bold, 9)) lines.push({ t: l, font: fonts.bold, size: 9, gap: 12 });
    const small = (t: string) => {
      for (const l of wrap(t, innerW, fonts.regular, 7)) lines.push({ t: l, font: fonts.regular, size: 7, gap: 9.6 });
    };
    small(data.sellerAddress);
    const stateInAddress = data.sellerAddress.toLowerCase().includes(data.sellerState.trim().toLowerCase());
    if (data.sellerState && !stateInAddress) small(`State: ${data.sellerState}`);
    if (data.sellerPhone) small(`Phone: ${data.sellerPhone}`);
    if (data.sellerEmail) small(`Email: ${data.sellerEmail}`);
    if (data.sellerWebsite) small(`Website: ${data.sellerWebsite}`);
    if (data.sellerPan) small(`PAN: ${data.sellerPan}`);
    small(data.sellerGstin ? `GSTIN: ${data.sellerGstin}` : "GSTIN: Unregistered / Exempt");

    let ty = y - 8;
    for (const l of lines) {
      text(l.t, left, ty, l.font, l.size);
      ty -= l.gap;
    }
    y = ty + 8 - 8;
    hline(y);
  };

  // ----- Invoice Details | Supply Details --------------------------------------
  const drawDetails = () => {
    const colW = FW / 2 - PAD - 6;
    const rightX = FX + FW / 2 + 6;
    const lead = 10.4;
    const paymentWord = summary.balance === 0 ? "Paid" : summary.received > 0 ? "Partially paid" : "Due";

    const invoiceRows = [
      `Invoice No.: ${data.invoiceNumber}`,
      `Date: ${formatInvoiceDate(data.issuedAt)}`,
      `Order ID: ${data.orderId}`,
      `Payment: ${paymentWord}`,
    ];
    const supplyRows = [
      `State: ${formatStateWithCode(data.payerState ?? data.placeOfSupply)}`,
      `Place of Supply: ${data.placeOfSupply}${data.placeOfSupplySource === "DEFAULT_FALLBACK" ? " (Default)" : ""}`,
      `Payment Ref: ${data.gatewayPaymentId ?? "-"}`,
    ];

    const columns: Array<[string, string[], number]> = [
      ["Invoice Details", invoiceRows, left],
      ["Supply Details", supplyRows, rightX],
    ];
    const built = columns.map(([title, rows, x]) => ({
      title,
      x,
      lines: rows.flatMap((r) => wrap(r, colW, fonts.regular, 7.2)),
    }));

    const top = y - 14;
    let tallest = 0;
    for (const col of built) {
      text(col.title, col.x, top, fonts.bold, 8);
      let ty = top - 13;
      for (const l of col.lines) {
        text(l, col.x, ty, fonts.regular, 7.2);
        ty -= lead;
      }
      tallest = Math.max(tallest, top - ty);
    }
    y = top - tallest - 2;
    hline(y);
  };

  // ----- BILL TO ---------------------------------------------------------------
  const drawBillTo = () => {
    const country =
      currency === "INR" && gstStateCode(data.payerState ?? data.placeOfSupply) ? "India" : null;
    const address = [data.payerState ?? data.placeOfSupply, country].filter(Boolean).join(", ");

    const top = y - 14;
    text("BILL TO", left, top, fonts.regular, 7.5, COLORS.muted);
    let ty = top - 13;
    for (const l of wrap(data.payerName || "Customer", innerW, fonts.bold, 9)) {
      text(l, left, ty, fonts.bold, 9);
      ty -= 11.5;
    }
    ty -= 2;
    const small = (t: string) => {
      for (const l of wrap(t, innerW, fonts.regular, 7)) {
        text(l, left, ty, fonts.regular, 7);
        ty -= 10;
      }
    };
    if (data.payerEmail) small(`Email: ${data.payerEmail}`);
    if (address) small(`Address: ${address}`);
    if (data.customerGstin) small(`GSTIN: ${data.customerGstin}`);
    y = ty + 10 - 8;
    hline(y);
  };

  // ----- ITEM & DESCRIPTION ------------------------------------------------------
  const xTotalR = right;
  const xTaxableR = right - 96;
  const xQtyR = right - 96 - 100;
  const descW = xQtyR - 40 - left;

  const drawTableHeader = () => {
    text("ITEM & DESCRIPTION", left, y - 14, fonts.regular, 7.5, COLORS.muted);
    const rowY = y - 32;
    text("Description", left, rowY, fonts.bold, 7.5);
    textRight("Qty", xQtyR, rowY, fonts.bold, 7.5);
    textRight("Taxable", xTaxableR, rowY, fonts.bold, 7.5);
    textRight("Total", xTotalR, rowY, fonts.bold, 7.5);
    y = rowY - 6;
    innerLine(y);
  };

  const itemHeight = (item: InvoiceLineItem) => {
    const descLines = wrap(item.description, descW, fonts.bold, 8).length;
    const detailLines = item.detail ? wrap(item.detail, descW, fonts.regular, 6.8).length : 0;
    return 10 + descLines * 10.4 + detailLines * 9 + 9 + 8;
  };

  const drawItem = (item: InvoiceLineItem) => {
    const first = y - 12;
    let ty = first;
    for (const l of wrap(item.description, descW, fonts.bold, 8)) {
      text(l, left, ty, fonts.bold, 8);
      ty -= 10.4;
    }
    ty += 1.4; // sit the muted lines directly under the description
    if (item.detail) {
      for (const l of wrap(item.detail, descW, fonts.regular, 6.8)) {
        text(l, left, ty, fonts.regular, 6.8, COLORS.muted);
        ty -= 9;
      }
    }
    text(`SAC: ${item.sacCode}`, left, ty, fonts.regular, 6.8, COLORS.muted);

    textRight(String(item.quantity), xQtyR, first, fonts.regular, 8);
    textRight(money(item.taxablePaise), xTaxableR, first, fonts.regular, 8);
    textRight(money(item.totalPaise), xTotalR, first, fonts.regular, 8);
    y -= itemHeight(item);
  };

  // ----- summary (Subtotal / GST / Grand Total / Payment) + words + notes + signature -----
  const labelX = FX + FW * 0.4;
  const gstRows: Array<{ label: string; value: number }> = [];
  if (data.tax.taxAmount > 0 || data.gstRatePct > 0) {
    if (data.tax.intraState) {
      gstRows.push({ label: `CGST (${data.tax.cgstPct}%)`, value: data.tax.cgstAmount });
      gstRows.push({ label: `SGST (${data.tax.sgstPct}%)`, value: data.tax.sgstAmount });
    } else {
      gstRows.push({ label: `IGST (${data.tax.igstPct}%)`, value: data.tax.igstAmount });
    }
  }

  const billingEmail = data.sellerEmail;
  const noteLines = ["Thank you for choosing Language Metrics! We appreciate your trust in our platform."];
  if (billingEmail) noteLines.push(`Billing queries: ${billingEmail}`);

  const wordLines = () => wrap(amountInWords(summary.total, currency), innerW, fonts.regular, 7);
  const noteWrapped = () => noteLines.flatMap((n) => wrap(n, innerW, fonts.regular, 7));

  const summaryHeight = () => 12 + (1 + gstRows.length) * 13 + 6 + 26 + 15 + 26 + 8;
  const closingHeight = () => {
    const words = 14 + 12 + wordLines().length * 9.6 + 10;
    const notes = 12 + noteWrapped().length * 9.6 + 10;
    return words + notes + 66;
  };
  const blockHeight = () => summaryHeight() + closingHeight();

  const drawSummary = () => {
    let ry = y - 14;
    const row = (label: string, value: string) => {
      text(label, labelX, ry, fonts.regular, 7.5);
      textRight(value, right, ry, fonts.regular, 7.5);
      ry -= 13;
    };
    row("Subtotal", money(data.tax.grossAmount));
    for (const g of gstRows) row(g.label, money(g.value));
    ry += 13 - 6;
    ry -= 6;
    innerLine(ry + 7);
    ry -= 8;

    text("Grand Total", labelX, ry, fonts.bold, 7.8);
    text(money(summary.total), labelX, ry - 12, fonts.bold, 9);
    ry -= 26;
    text("Payment Received", labelX, ry, fonts.regular, 7.5);
    textRight(money(summary.received), right, ry, fonts.regular, 7.5);
    ry -= 15;
    text("Balance Due", labelX, ry, fonts.bold, 7.8);
    text(money(summary.balance), labelX, ry - 12, fonts.bold, 9, summary.balance > 0 ? COLORS.red : COLORS.ink);
    ry -= 26;
    y = ry + 2;
    hline(y);
  };

  const drawClosing = () => {
    let ty = y - 14;
    text("Amount in Words", left, ty, fonts.bold, 8);
    ty -= 12;
    for (const l of wordLines()) {
      text(l, left, ty, fonts.regular, 7);
      ty -= 9.6;
    }
    ty -= 6;
    text("Notes", left, ty, fonts.bold, 8);
    ty -= 12;
    for (const l of noteWrapped()) {
      text(l, left, ty, fonts.regular, 7);
      ty -= 9.6;
    }
    ty -= 2;
    hline(ty);
    const sigTop = ty - 16;
    textRight(`For ${data.sellerName}`, right, sigTop, fonts.bold, 8);
    textRight("Authorized Signatory", right, sigTop - 34, fonts.regular, 7, COLORS.muted);
    y = sigTop - 48;
  };

  // ----- compose -----------------------------------------------------------
  newPage();
  drawHeader();
  drawDetails();
  drawBillTo();
  drawTableHeader();

  for (const item of data.lineItems) {
    if (y - itemHeight(item) < CONTENT_BOTTOM) {
      newPage();
      drawTableHeader();
    }
    drawItem(item);
  }
  innerLine(y + 2);
  y -= 2;

  // Keep the whole summary / words / notes / signature block on one page.
  if (y - blockHeight() < CONTENT_BOTTOM) newPage();
  drawSummary();
  drawClosing();

  // ----- footer on every page ----------------------------------------------
  pages.forEach((p, idx) => {
    page = p;
    const note = "*This is a computer generated invoice and does not require a physical copy";
    text(note, PAGE_W / 2 - widthOf(note, fonts.regular, 6.8) / 2, FRAME_BOTTOM + 11, fonts.regular, 6.8, COLORS.muted);
    if (pages.length > 1) {
      textRight(`Page ${idx + 1} of ${pages.length}`, FX + FW - 8, FRAME_BOTTOM + 11, fonts.regular, 6.8, COLORS.muted);
    }
  });

  const bytes = await pdfDoc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}
