/**
 * TEACHER PAYOUT RECEIPT / payment acknowledgement, as a PDF.
 *
 * This is deliberately not an invoice. It records that the platform paid a
 * teacher an amount on a date to a masked destination, and it says in plain
 * words that it is not a GST tax invoice. It never prints a full account
 * number or UPI id, and shows no GSTIN.
 *
 * Same engine and assets as the invoice (pdf-lib, the embedded Noto Sans
 * subset, the Language Metrics logo), so it renders identically everywhere
 * and the rupee sign draws correctly. No filesystem or network access.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { invoiceAssets } from "./invoice-assets";
import { amountInWords, formatMoney } from "./invoice-format";

export interface PayoutReceiptIssuer {
  name: string;
  address: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
}

export interface PayoutReceiptData {
  receiptNumber: string;
  issuedAt: Date;
  payoutReference: string;
  teacherName: string;
  teacherId: string;
  teacherEmail: string;
  /** Whole rupees. */
  amount: number;
  methodLabel: string;
  /** Already masked: never a full number or UPI id. */
  destinationMasked: string;
  utr: string;
  paidAt: Date;
  issuer: PayoutReceiptIssuer;
}

/** Issuer details from the same environment the invoices use, tolerating the optional ones being absent. */
export function getPayoutReceiptIssuer(env: Record<string, string | undefined> = process.env): PayoutReceiptIssuer {
  const v = (k: string) => env[k]?.trim() || null;
  return {
    name: v("INVOICE_SELLER_NAME") ?? "Language Metrics",
    address: v("INVOICE_SELLER_ADDRESS"),
    email: v("INVOICE_SELLER_EMAIL") ?? v("INVOICE_EMAIL_FROM"),
    phone: v("INVOICE_SELLER_PHONE"),
    website: v("INVOICE_SELLER_WEBSITE") ?? "www.languagemetrics.in",
  };
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 28;
const PAD = 22;
const COLORS = {
  ink: rgb(0.07, 0.07, 0.07),
  muted: rgb(0.38, 0.38, 0.38),
  line: rgb(0.78, 0.78, 0.78),
  navy: rgb(0.06, 0.16, 0.36),
  paidText: rgb(0.09, 0.45, 0.2),
  paidFill: rgb(0.86, 0.96, 0.88),
  panel: rgb(0.965, 0.968, 0.975),
};
type Color = ReturnType<typeof rgb>;

const istDate = (d: Date) => new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" }).format(d);
const istDateTime = (d: Date) => new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d) + " IST";

/** Replaces characters the embedded font cannot draw (emoji, other scripts) so rendering never throws. */
function makeSanitizer(font: PDFFont) {
  const supported = new Set(font.getCharacterSet());
  return (value: string): string => {
    let out = "";
    for (const ch of value.normalize("NFC")) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp === 10) out += "\n";
      else if (cp < 32 || cp === 127 || (cp >= 0x200b && cp <= 0x200f) || cp === 0xfe0f) out += " ";
      else if (supported.has(cp)) out += ch;
      else if (/\p{L}/u.test(ch)) out += "?";
    }
    return out.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
  };
}

export async function generatePayoutReceiptPdf(data: PayoutReceiptData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(invoiceAssets.fontRegular(), { subset: true });
  const bold = await pdf.embedFont(invoiceAssets.fontBold(), { subset: true });
  const logo = await pdf.embedJpg(invoiceAssets.logoJpeg());
  const clean = makeSanitizer(regular);

  pdf.setTitle(`Teacher Payout Receipt ${clean(data.receiptNumber)}`);
  pdf.setSubject("Payment acknowledgement for a teacher payout. Not a GST tax invoice.");
  pdf.setCreator(clean(data.issuer.name));
  pdf.setProducer("Language Metrics Payout Receipt Service");
  pdf.setCreationDate(data.issuedAt);
  pdf.setModificationDate(data.issuedAt);

  const page: PDFPage = pdf.addPage([PAGE_W, PAGE_H]);
  const left = M + PAD;
  const right = PAGE_W - M - PAD;
  const width = right - left;

  const w = (value: string, font: PDFFont, size: number) => font.widthOfTextAtSize(clean(value).replaceAll("\n", " "), size);
  const text = (value: string, x: number, y: number, font: PDFFont, size: number, color: Color = COLORS.ink) => {
    const v = clean(value).replaceAll("\n", " ");
    if (v) page.drawText(v, { x, y, font, size, color });
  };
  const textRight = (value: string, rx: number, y: number, font: PDFFont, size: number, color?: Color) =>
    text(value, rx - w(value, font, size), y, font, size, color);
  const hline = (y: number, x1 = left, x2 = right, color: Color = COLORS.line) =>
    page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.6, color });
  const wrap = (value: string, maxW: number, font: PDFFont, size: number): string[] => {
    const out: string[] = [];
    let line = "";
    for (const word of clean(value).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (w(next, font, size) <= maxW) line = next;
      else {
        if (line) out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
    return out;
  };

  // Frame
  page.drawRectangle({ x: M, y: M, width: PAGE_W - M * 2, height: PAGE_H - M * 2, borderColor: COLORS.line, borderWidth: 0.8 });

  // Header: logo left, document title right
  let y = PAGE_H - M - PAD;
  const logoH = 40;
  const logoW = (logo.width / logo.height) * logoH;
  page.drawImage(logo, { x: left, y: y - logoH, width: logoW, height: logoH });
  textRight("TEACHER PAYOUT RECEIPT", right, y - 14, bold, 16, COLORS.navy);
  textRight("Payment acknowledgement", right, y - 29, regular, 9.5, COLORS.muted);
  y -= logoH + 14;
  hline(y);

  // Issuer
  y -= 20;
  text(data.issuer.name, left, y, bold, 11.5);
  y -= 14;
  for (const l of wrap(data.issuer.address ?? "", width * 0.65, regular, 9)) {
    text(l, left, y, regular, 9, COLORS.muted);
    y -= 12;
  }
  const contact = [data.issuer.email, data.issuer.phone, data.issuer.website].filter(Boolean).join("  |  ");
  if (contact) {
    text(contact, left, y, regular, 9, COLORS.muted);
    y -= 12;
  }

  // Receipt facts (left) and PAID badge (right)
  y -= 14;
  hline(y);
  y -= 22;
  const colB = left + width / 2;
  const fact = (label: string, value: string, x: number, yy: number) => {
    text(label, x, yy, regular, 8.5, COLORS.muted);
    text(value, x, yy - 13, bold, 10.5);
  };
  fact("Receipt number", data.receiptNumber, left, y);
  fact("Receipt date", istDate(data.issuedAt), colB, y);
  y -= 38;
  fact("Payout reference", data.payoutReference, left, y);
  fact("Payment date", istDateTime(data.paidAt), colB, y);
  // status badge
  const badgeW = 52;
  const badgeX = right - badgeW;
  page.drawRectangle({ x: badgeX, y: y + 22, width: badgeW, height: 18, color: COLORS.paidFill, borderColor: COLORS.paidText, borderWidth: 0.7 });
  text("PAID", badgeX + (badgeW - w("PAID", bold, 10)) / 2, y + 27.5, bold, 10, COLORS.paidText);

  // Paid to
  y -= 34;
  hline(y);
  y -= 22;
  text("PAID TO", left, y, bold, 9, COLORS.navy);
  y -= 18;
  const row = (label: string, value: string, yy: number) => {
    text(label, left, yy, regular, 9.5, COLORS.muted);
    for (const [i, l] of wrap(value, width * 0.62, bold, 10).entries()) text(l, left + width * 0.34, yy - i * 12, bold, 10);
  };
  row("Teacher name", data.teacherName, y);
  y -= 18;
  row("Teacher ID", data.teacherId, y);
  y -= 18;
  row("Registered email", data.teacherEmail, y);

  // Payment details
  y -= 26;
  hline(y);
  y -= 22;
  text("PAYMENT DETAILS", left, y, bold, 9, COLORS.navy);
  y -= 18;
  row("Payment method", data.methodLabel, y);
  y -= 18;
  row("Paid to account", data.destinationMasked, y);
  y -= 18;
  row("Transaction reference (UTR)", data.utr, y);

  // Amount
  y -= 30;
  const boxH = 76;
  page.drawRectangle({ x: left, y: y - boxH, width, height: boxH, color: COLORS.panel, borderColor: COLORS.line, borderWidth: 0.6 });
  text("Amount paid", left + 16, y - 20, regular, 9.5, COLORS.muted);
  text(formatMoney(data.amount * 100, "INR"), left + 16, y - 46, bold, 24, COLORS.navy);
  const words = wrap(amountInWords(data.amount * 100, "INR"), width - 32, regular, 9);
  words.slice(0, 2).forEach((l, i) => text(l, left + 16, y - 62 - i * 11, regular, 9, COLORS.muted));
  y -= boxH + 26;

  // Notes
  const notes = [
    "This is a payout receipt and payment acknowledgement. It is not a GST tax invoice.",
    "The amount is the teacher's net earnings, after the platform commission, as recorded in the earnings ledger. Only the last digits of the destination account are shown.",
  ];
  for (const n of notes) {
    for (const l of wrap(n, width, regular, 8.5)) {
      text(l, left, y, regular, 8.5, COLORS.muted);
      y -= 11.5;
    }
    y -= 3;
  }

  // Authorised signatory
  y -= 18;
  textRight(`For ${data.issuer.name}`, right, y, bold, 10);
  y -= 36;
  hline(y, right - 150, right);
  y -= 13;
  textRight("Authorised Signatory", right, y, regular, 9, COLORS.muted);

  // Footer
  hline(M + 26, M, PAGE_W - M);
  text(`${data.receiptNumber}  |  Generated ${istDateTime(data.issuedAt)}`, left, M + 10, regular, 8, COLORS.muted);
  textRight("Page 1 of 1", right, M + 10, regular, 8, COLORS.muted);

  return Buffer.from(await pdf.save());
}
