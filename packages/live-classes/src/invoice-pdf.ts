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
  formatMinorAmount,
  formatMoney,
  formatStateWithCode,
  gstStateCode,
} from "./invoice-format";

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
  /** Optional header details; omitted from the PDF when not configured. */
  sellerPan?: string | null;
  sellerPhone?: string | null;
  sellerEmail?: string | null;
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
// ---------------------------------------------------------------------------
// Renderer — layout follows the approved reference invoice (A4 portrait):
//   outer frame -> header (logo, seller block, "TAX INVOICE") -> two-column
//   details grid -> Bill To / Ship To -> items table (with tax column groups)
//   -> words/notes + totals band -> authorised-signatory box -> footer note.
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

const COLORS = {
  ink: rgb(0.07, 0.07, 0.07),
  muted: rgb(0.38, 0.38, 0.38),
  line: rgb(0.66, 0.66, 0.66),
  headFill: rgb(0.93, 0.93, 0.93),
  red: rgb(0.8, 0.1, 0.1),
};

type Color = ReturnType<typeof rgb>;

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  boldItalic: PDFFont;
}

interface TaxColumn {
  label: string;
  pct: number;
  amountOf: (item: InvoiceLineItem) => number;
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

export async function generateInvoicePdfBuffer(data: InvoicePdfData): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const fonts: Fonts = {
    regular: await pdfDoc.embedFont(invoiceAssets.fontRegular(), { subset: true }),
    bold: await pdfDoc.embedFont(invoiceAssets.fontBold(), { subset: true }),
    boldItalic: await pdfDoc.embedFont(invoiceAssets.fontBoldItalic(), { subset: true }),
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

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = FRAME_TOP;

  // ----- drawing primitives ------------------------------------------------
  const widthOf = (text: string, font: PDFFont, size: number) => font.widthOfTextAtSize(text, size);

  const text = (
    value: string,
    x: number,
    yy: number,
    font: PDFFont,
    size: number,
    color: Color = COLORS.ink,
  ) => {
    const v = clean(value).replaceAll("\n", " ");
    if (v) page.drawText(v, { x, y: yy, font, size, color });
  };
  const textRight = (value: string, rightX: number, yy: number, font: PDFFont, size: number, color?: Color) => {
    const v = clean(value).replaceAll("\n", " ");
    text(v, rightX - widthOf(v, font, size), yy, font, size, color);
  };
  const textCenter = (value: string, cx: number, yy: number, font: PDFFont, size: number, color?: Color) => {
    const v = clean(value).replaceAll("\n", " ");
    text(v, cx - widthOf(v, font, size) / 2, yy, font, size, color);
  };
  const hline = (x1: number, x2: number, yy: number, thickness = 0.6) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness, color: COLORS.line });
  const vline = (xx: number, y1: number, y2: number, thickness = 0.6) =>
    page.drawLine({ start: { x: xx, y: y1 }, end: { x: xx, y: y2 }, thickness, color: COLORS.line });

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

  // ----- header ------------------------------------------------------------
  const drawHeader = () => {
    const pad = 12;
    const logoSize = 78;
    const titleSize = 20;
    const titleW = widthOf(docTitle, fonts.regular, titleSize);
    const textX = FX + pad + logoSize + 16;
    const textMaxW = Math.max(190, FX + FW - pad - titleW - 14 - textX);

    const lines: Array<{ t: string; font: PDFFont; size: number; gap: number }> = [];
    for (const l of wrap(data.sellerName, textMaxW, fonts.bold, 12.5)) {
      lines.push({ t: l, font: fonts.bold, size: 12.5, gap: 14 });
    }
    const small = (t: string) => {
      for (const l of wrap(t, textMaxW, fonts.regular, 7.5)) lines.push({ t: l, font: fonts.regular, size: 7.5, gap: 9.6 });
    };
    small(data.sellerAddress);
    const stateInAddress = data.sellerAddress.toLowerCase().includes(data.sellerState.trim().toLowerCase());
    if (data.sellerState && !stateInAddress) small(`State: ${data.sellerState}`);
    if (data.sellerPhone) small(`Phone: ${data.sellerPhone}`);
    if (data.sellerEmail) small(`Email: ${data.sellerEmail}`);
    if (data.sellerPan) small(`PAN No: ${data.sellerPan}`);
    small(data.sellerGstin ? `GSTIN: ${data.sellerGstin}` : "GSTIN: Unregistered / Exempt");

    const textBlockH = lines.reduce((sum, l) => sum + l.gap, 0);
    const headerH = Math.max(logoSize, textBlockH) + pad * 2;

    page.drawImage(logo, { x: FX + pad, y: y - pad - logoSize, width: logoSize, height: logoSize * (logo.height / logo.width) });

    let ty = y - pad - 10;
    for (const l of lines) {
      text(l.t, textX, ty, l.font, l.size);
      ty -= l.gap;
    }
    textRight(docTitle, FX + FW - pad, y - headerH + 14, fonts.regular, titleSize);

    y -= headerH;
    hline(FX, FX + FW, y);
  };

  // ----- details grid ------------------------------------------------------
  const drawDetailsGrid = () => {
    const half = FW / 2;
    const labelW = 100;
    const valueW = half - labelW - 16;
    const rowLead = 9.4;
    const roleLabel = data.payerRole ? data.payerRole.charAt(0) + data.payerRole.slice(1).toLowerCase() : "Customer";
    const dash = "-";

    const left: Array<[string, string]> = [
      ["INVOICE#", data.invoiceNumber],
      ["DATE", formatInvoiceDate(data.issuedAt)],
      ["TERMS", "Due On Receipt"],
      ["DUE DATE", formatInvoiceDate(data.issuedAt)],
      ["ORDER ID", data.orderId],
    ];
    const right: Array<[string, string]> = [
      ["Name Of State", formatStateWithCode(data.payerState ?? data.placeOfSupply)],
      ["Payment Ref", data.gatewayPaymentId ?? dash],
      ["Account Type", roleLabel],
      ["Customer Email", data.payerEmail ?? dash],
      [
        "Place Of Supply",
        `${data.placeOfSupply}${data.placeOfSupplySource === "DEFAULT_FALLBACK" ? " (Default)" : ""}`,
      ],
    ];

    y -= 3;
    const gridTop = y + 3;
    for (let i = 0; i < left.length; i++) {
      const [ll, lv] = left[i] as [string, string];
      const [rl, rv] = right[i] as [string, string];
      const lLines = wrap(lv, valueW, fonts.bold, 7.5);
      const rLines = wrap(rv, valueW, fonts.bold, 7.5);
      const rows = Math.max(lLines.length, rLines.length);
      const baseline = y - 8;
      text(ll, FX + 6, baseline, fonts.regular, 7.5);
      text(":", FX + 6 + labelW, baseline, fonts.bold, 7.5);
      lLines.forEach((l, k) => text(l, FX + 6 + labelW + 6, baseline - k * rowLead, fonts.bold, 7.5));
      text(rl, FX + half + 6, baseline, fonts.regular, 7.5);
      text(":", FX + half + 6 + labelW, baseline, fonts.bold, 7.5);
      rLines.forEach((l, k) => text(l, FX + half + 6 + labelW + 6, baseline - k * rowLead, fonts.bold, 7.5));
      y -= rows * rowLead + 2.4;
    }
    y -= 3;
    vline(FX + half, gridTop, y);
    hline(FX, FX + FW, y);
  };

  // ----- bill to / ship to -------------------------------------------------
  const drawParties = () => {
    const half = FW / 2;
    const barH = 12.5;
    const pad = 6;
    const innerW = half - pad * 2;

    // Header bars
    for (const [label, x] of [["Bill To", FX], ["Ship To", FX + half]] as const) {
      page.drawRectangle({ x, y: y - barH, width: half, height: barH, color: COLORS.headFill });
      text(label, x + pad, y - barH + 3.6, fonts.bold, 7.5);
    }
    y -= barH;
    hline(FX, FX + FW, y);

    const country = data.currency.toUpperCase() === "INR" && gstStateCode(data.payerState ?? data.placeOfSupply) ? "India" : null;
    const stateLine = [data.payerState ?? data.placeOfSupply, country].filter(Boolean).join(", ");

    const build = (withContact: boolean) => {
      const out: Array<{ t: string; font: PDFFont; size: number }> = [];
      for (const l of wrap(data.payerName || "Customer", innerW, fonts.bold, 8.5)) out.push({ t: l, font: fonts.bold, size: 8.5 });
      if (withContact && data.payerEmail) for (const l of wrap(`Attn: ${data.payerEmail}`, innerW, fonts.regular, 7.5)) out.push({ t: l, font: fonts.regular, size: 7.5 });
      for (const l of wrap(stateLine, innerW, fonts.regular, 7.5)) out.push({ t: l, font: fonts.regular, size: 7.5 });
      if (withContact && data.customerGstin) for (const l of wrap(`GSTIN: ${data.customerGstin}`, innerW, fonts.regular, 7.5)) out.push({ t: l, font: fonts.regular, size: 7.5 });
      return out;
    };
    const bill = build(true);
    const ship = build(false);
    const lead = (s: number) => (s >= 8 ? 11.5 : 9.8);
    const heightOf = (ls: typeof bill) => ls.reduce((sum, l) => sum + lead(l.size), 0);
    const blockH = Math.max(62, Math.max(heightOf(bill), heightOf(ship)) + 14);

    for (const [lines, x] of [[bill, FX], [ship, FX + half]] as const) {
      let ty = y - 14;
      for (const l of lines) {
        text(l.t, x + pad, ty, l.font, l.size);
        ty -= lead(l.size);
      }
    }
    vline(FX + half, y, y - blockH);
    y -= blockH;
    hline(FX, FX + FW, y);
  };

  // ----- items table -------------------------------------------------------
  const taxColumns: TaxColumn[] = [];
  if (data.tax.taxAmount > 0 || data.gstRatePct > 0) {
    if (data.tax.intraState) {
      taxColumns.push({ label: "CGST", pct: data.tax.cgstPct, amountOf: (i) => Math.floor(i.taxPaise / 2) });
      taxColumns.push({ label: "SGST", pct: data.tax.sgstPct, amountOf: (i) => i.taxPaise - Math.floor(i.taxPaise / 2) });
    } else {
      taxColumns.push({ label: "IGST", pct: data.tax.igstPct, amountOf: (i) => i.taxPaise });
    }
  }

  const COL_QTY = 36;
  const COL_RATE = 68;
  const COL_PCT = 30;
  const COL_TAXAMT = 60;
  const COL_AMOUNT = 80;
  const colItem = FW - COL_QTY - COL_RATE - COL_AMOUNT - taxColumns.length * (COL_PCT + COL_TAXAMT);

  // x boundaries (left edge of each column), derived once.
  const xItem = FX;
  const xQty = xItem + colItem;
  const xRate = xQty + COL_QTY;
  const xTax0 = xRate + COL_RATE;
  const xAmount = xTax0 + taxColumns.length * (COL_PCT + COL_TAXAMT);
  const xEnd = FX + FW;
  // Full-height column dividers; the "%" | "Amt" split inside a tax group is drawn separately.
  const fullEdges = [xQty, xRate, ...taxColumns.map((_, k) => xTax0 + k * (COL_PCT + COL_TAXAMT)), xAmount];

  const drawTableHeader = () => {
    const grouped = taxColumns.length > 0;
    const groupH = grouped ? 12 : 0;
    const subH = grouped ? 13 : 18;
    const totalH = groupH + subH;
    page.drawRectangle({ x: FX, y: y - totalH, width: FW, height: totalH, color: COLORS.headFill });
    hline(FX, FX + FW, y - totalH);
    const money = currency === "INR" ? "" : ` (${currency})`;

    if (grouped) {
      taxColumns.forEach((c, k) => {
        const gx = xTax0 + k * (COL_PCT + COL_TAXAMT);
        textCenter(c.label, gx + (COL_PCT + COL_TAXAMT) / 2, y - 8.8, fonts.bold, 7.5);
        hline(gx, gx + COL_PCT + COL_TAXAMT, y - groupH, 0.5);
        vline(gx + COL_PCT, y - groupH, y - totalH, 0.5);
        textRight("%", gx + COL_PCT - 4, y - groupH - 9.4, fonts.bold, 7.5);
        textRight("Amt", gx + COL_PCT + COL_TAXAMT - 5, y - groupH - 9.4, fonts.bold, 7.5);
      });
    }
    const baseline = grouped ? y - totalH + 4.2 : y - 12;
    text("Item & Description", xItem + 6, baseline, fonts.bold, 7.5);
    textRight("Qty", xRate - 5, baseline, fonts.bold, 7.5);
    textRight(`Rate${money}`, xTax0 - 5, baseline, fonts.bold, 7.5);
    textRight(`Amount${money}`, xEnd - 6, baseline, fonts.bold, 7.5);
    for (const ex of fullEdges) vline(ex, y, y - totalH, 0.6);
    y -= totalH;
  };

  const drawRowVerticals = (top: number, bottom: number) => {
    for (const ex of fullEdges) vline(ex, top, bottom);
    taxColumns.forEach((_, k) => vline(xTax0 + k * (COL_PCT + COL_TAXAMT) + COL_PCT, top, bottom));
  };

  // ----- totals / words / signature -----------------------------------------
  // The totals box starts at the Rate column's left edge, as in the reference design.
  const totalsW = Math.max(xEnd - xRate, 210);
  const divX = FX + FW - totalsW;
  const sigH = 74;

  const buildTotalsRows = () => {
    const rows: Array<{ label: string; value: string; bold?: boolean; red?: boolean; ruleAbove?: boolean }> = [
      { label: "Sub Total", value: formatMinorAmount(data.tax.grossAmount, currency) },
    ];
    for (const c of taxColumns) {
      const amount = c.label === "CGST" ? data.tax.cgstAmount : c.label === "SGST" ? data.tax.sgstAmount : data.tax.igstAmount;
      rows.push({ label: `${c.label} (${c.pct}%)`, value: formatMinorAmount(amount, currency) });
    }
    rows.push({ label: "Total", value: formatMoney(data.tax.totalAmount, currency), bold: true });
    rows.push({ label: "Payment Made", value: `(-) ${formatMinorAmount(data.tax.totalAmount, currency)}`, red: true });
    rows.push({ label: "Balance Due", value: formatMoney(0, currency), bold: true, ruleAbove: true });
    return rows;
  };

  // Non-breaking spaces keep a phone number on one line when the note wraps.
  const contactBits = [data.sellerEmail, data.sellerPhone?.replaceAll(" ", " ")].filter(Boolean).join("  |  ");
  const notesLines = ["Thank you for your business."];
  if (contactBits) notesLines.push(`For billing and GST queries, please contact: ${contactBits}`);

  const drawTotalsBand = () => {
    const leftW = FW - totalsW;
    const rows = buildTotalsRows();
    const rowH = 15;
    const totalsH = rows.length * rowH + 10;

    const wordLines = wrap(amountInWords(data.tax.totalAmount, currency), leftW - 14, fonts.boldItalic, 7.5);
    const noteWrapped = notesLines.flatMap((n) => wrap(n, leftW - 14, fonts.regular, 7.5));
    const leftH = 10 + 11 + wordLines.length * 9.8 + 12 + 11 + noteWrapped.length * 9.8 + 8;
    const bandH = Math.max(totalsH, leftH);

    const bandTop = y;
    // left
    let ly = bandTop - 14;
    text("Total In Words", FX + 6, ly, fonts.regular, 7.5);
    ly -= 12;
    for (const l of wordLines) {
      text(l, FX + 6, ly, fonts.boldItalic, 7.5);
      ly -= 9.8;
    }
    ly -= 12;
    text("Notes", FX + 6, ly, fonts.regular, 7.5, COLORS.muted);
    ly -= 11;
    for (const l of noteWrapped) {
      text(l, FX + 6, ly, fonts.regular, 7.5);
      ly -= 9.8;
    }

    // right
    const labelRight = divX + totalsW * 0.58;
    let ry = bandTop - 14;
    for (const r of rows) {
      if (r.ruleAbove) {
        hline(divX, FX + FW, ry + rowH - 4.5, 0.6);
      }
      const font = r.bold ? fonts.bold : fonts.regular;
      textRight(r.label, labelRight, ry, font, 7.8, r.red ? COLORS.red : COLORS.ink);
      textRight(r.value, FX + FW - 10, ry, font, r.bold ? 8.6 : 7.8, r.red ? COLORS.red : COLORS.ink);
      ry -= rowH;
    }

    y = bandTop - bandH;
    hline(FX, FX + FW, y);

    // signature box
    const sigTop = y;
    const sigName = wrap(data.sellerName, totalsW - 16, fonts.regular, 7.5);
    let sy = sigTop - 12;
    for (const l of sigName) {
      textCenter(l, divX + totalsW / 2, sy, fonts.regular, 7.5);
      sy -= 9.6;
    }
    textCenter("Authorized Signatory", divX + totalsW / 2, sigTop - sigH + 8, fonts.regular, 7.5);
    y = sigTop - sigH;
    hline(divX, FX + FW, y);
    vline(divX, bandTop, y);
  };

  const bandAndSigHeight = (): number => {
    const leftW = FW - totalsW;
    const rows = buildTotalsRows();
    const totalsH = rows.length * 15 + 10;
    const wordLines = wrap(amountInWords(data.tax.totalAmount, currency), leftW - 14, fonts.boldItalic, 7.5);
    const noteWrapped = notesLines.flatMap((n) => wrap(n, leftW - 14, fonts.regular, 7.5));
    const leftH = 10 + 11 + wordLines.length * 9.8 + 12 + 11 + noteWrapped.length * 9.8 + 8;
    const sigNameLines = wrap(data.sellerName, totalsW - 16, fonts.regular, 7.5).length;
    return Math.max(totalsH, leftH) + Math.max(sigH, 12 + sigNameLines * 9.6 + 22);
  };

  // ----- compose -----------------------------------------------------------
  newPage();
  drawHeader();
  drawDetailsGrid();
  drawParties();

  drawTableHeader();
  const MIN_BODY_H = 66;
  let bodyStart = y;
  const closeBodySegment = (minHeight: number) => {
    const used = bodyStart - y;
    if (used < minHeight) y = bodyStart - minHeight;
    drawRowVerticals(bodyStart, y);
    hline(FX, FX + FW, y);
  };

  for (const item of data.lineItems) {
    const descLines = wrap(item.description, colItem - 14, fonts.regular, 8);
    const rowH = 7 + descLines.length * 10 + 9 + 6;

    if (y - rowH < CONTENT_BOTTOM) {
      closeBodySegment(0);
      newPage();
      drawTableHeader();
      bodyStart = y;
    }

    let ty = y - 12;
    for (const l of descLines) {
      text(l, xItem + 6, ty, fonts.regular, 8);
      ty -= 10;
    }
    text(`SAC: ${item.sacCode}`, xItem + 6, ty - 1, fonts.regular, 6.5, COLORS.muted);

    const first = y - 12;
    textRight(item.quantity.toFixed(2), xRate - 5, first, fonts.regular, 8);
    textRight(formatMinorAmount(item.unitPricePaise, currency), xTax0 - 5, first, fonts.regular, 8);
    taxColumns.forEach((c, k) => {
      const gx = xTax0 + k * (COL_PCT + COL_TAXAMT);
      textRight(`${c.pct}%`, gx + COL_PCT - 4, first, fonts.regular, 8);
      textRight(formatMinorAmount(c.amountOf(item), currency), gx + COL_PCT + COL_TAXAMT - 5, first, fonts.regular, 8);
    });
    textRight(formatMinorAmount(item.taxablePaise, currency), xEnd - 6, first, fonts.regular, 8);
    y -= rowH;
  }
  closeBodySegment(pages.length === 1 ? MIN_BODY_H : 0);

  if (y - bandAndSigHeight() < CONTENT_BOTTOM) newPage();
  drawTotalsBand();

  // ----- footer on every page ----------------------------------------------
  pages.forEach((p, idx) => {
    page = p;
    textCenter(
      "*This is a computer generated invoice and does not require a physical copy",
      PAGE_W / 2,
      FRAME_BOTTOM + 11,
      fonts.regular,
      6.8,
      COLORS.muted,
    );
    if (pages.length > 1) {
      textRight(`Page ${idx + 1} of ${pages.length}`, FX + FW - 8, FRAME_BOTTOM + 11, fonts.regular, 6.8, COLORS.muted);
    }
  });

  const bytes = await pdfDoc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}
