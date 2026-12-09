/**
 * Storing and serving payout receipts.
 *
 * A receipt exists only for a PAID payout and is built from the payout row
 * itself (amount, UTR, masked destination, receipt number), so regenerating it
 * always gives the same document. Files live in the same private bucket the
 * invoices use, under `payout-receipts/<teacherId>/<payoutId>.pdf`, and are
 * only ever returned through the helpers below, which check who is asking.
 */
import { db } from "@repo/database";
import { log } from "@repo/logger";
import { downloadPrivateInvoicePdf, uploadPrivateInvoicePdf } from "./invoice-storage";
import { generatePayoutReceiptPdf, getPayoutReceiptIssuer, type PayoutReceiptData } from "./payout-receipt-pdf";

export class PayoutReceiptError extends Error {
  constructor(message: string, readonly code: "NOT_FOUND" | "NOT_PAID") {
    super(message);
    this.name = "PayoutReceiptError";
  }
}

const methodText = (m: string | null) => (m === "UPI" ? "UPI" : "Bank transfer");

export const receiptStoragePathFor = (teacherId: string, payoutId: string) => `payout-receipts/${teacherId}/${payoutId}.pdf`;
export const receiptFileName = (receiptNumber: string) => `payout-receipt-${receiptNumber.replaceAll("/", "-")}.pdf`;

async function loadReceiptData(payoutId: string): Promise<{ data: PayoutReceiptData; teacherId: string; storagePath: string | null }> {
  const payout = await db.payout.findUnique({
    where: { id: payoutId },
    include: { teacher: { select: { name: true, user: { select: { email: true } } } } },
  });
  if (!payout) throw new PayoutReceiptError("Payout not found.", "NOT_FOUND");
  if (payout.status !== "PAID" || !payout.receiptNumber || !payout.paidAt || !payout.transactionRef) {
    throw new PayoutReceiptError("A receipt is only available for a paid payout.", "NOT_PAID");
  }
  return {
    teacherId: payout.teacherId,
    storagePath: payout.receiptStoragePath,
    data: {
      receiptNumber: payout.receiptNumber,
      issuedAt: payout.receiptGeneratedAt ?? payout.paidAt,
      payoutReference: payout.payoutReference ?? payout.id,
      teacherName: payout.teacher.name,
      teacherId: payout.teacherId,
      teacherEmail: payout.teacher.user.email,
      amount: payout.amount,
      methodLabel: methodText(payout.paymentMethod),
      destinationMasked: payout.destinationMasked ?? "-",
      utr: payout.transactionRef,
      paidAt: payout.paidAt,
      issuer: getPayoutReceiptIssuer(),
    },
  };
}

/**
 * Make sure the receipt PDF exists in storage and is recorded on the payout.
 * Safe to call repeatedly and concurrently. Throws on storage failure so a
 * caller that must not fail (the payout confirmation) can catch it; the file is
 * regenerated on the next download or retry.
 */
export async function ensurePayoutReceipt(payoutId: string): Promise<{ storagePath: string }> {
  const { data, teacherId, storagePath } = await loadReceiptData(payoutId);
  if (storagePath) return { storagePath };
  const pdf = await generatePayoutReceiptPdf({ ...data, issuedAt: new Date() });
  const key = await uploadPrivateInvoicePdf(receiptStoragePathFor(teacherId, payoutId), pdf);
  await db.payout.updateMany({
    where: { id: payoutId, receiptStoragePath: null },
    data: { receiptStoragePath: key, receiptGeneratedAt: new Date() },
  });
  return { storagePath: key };
}

/** The receipt bytes, generating and storing them first if they are missing. */
export async function loadPayoutReceipt(payoutId: string): Promise<{ filename: string; content: Buffer }> {
  const { data } = await loadReceiptData(payoutId);
  const { storagePath } = await ensurePayoutReceipt(payoutId);
  try {
    return { filename: receiptFileName(data.receiptNumber), content: await downloadPrivateInvoicePdf(storagePath) };
  } catch (err) {
    // The stored object went missing (e.g. a bucket was swapped): rebuild it from the payout.
    log.warn("Payout receipt missing from storage; regenerating", { payoutId, error: err instanceof Error ? err.message : String(err) });
    const fresh = await generatePayoutReceiptPdf(data);
    await uploadPrivateInvoicePdf(storagePath, fresh);
    return { filename: receiptFileName(data.receiptNumber), content: fresh };
  }
}

/**
 * Teacher download: the payout must belong to this teacher. A payout that is
 * someone else's is reported exactly like one that does not exist.
 */
export async function loadPayoutReceiptForTeacher(teacherId: string, payoutId: string): Promise<{ filename: string; content: Buffer }> {
  const owned = await db.payout.findFirst({ where: { id: payoutId, teacherId }, select: { id: true } });
  if (!owned) throw new PayoutReceiptError("Payout not found.", "NOT_FOUND");
  return loadPayoutReceipt(payoutId);
}
