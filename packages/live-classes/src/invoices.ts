/**
 * Core invoice orchestration service.
 *
 * Single idempotent entry point `ensureInvoiceForPayment(paymentId)` safe to call
 * concurrently from Cashfree webhooks, verify routes, cron reconciliation, and
 * admin actions. Never throws out of `ensureInvoiceForPayment` or blocks
 * payment settlement.
 */

import {
  db,
  Prisma,
  type Invoice,
  type InvoiceEmailStatus,
  type InvoiceStatus,
  type PaymentType,
  type UserRole,
} from "@repo/database";
import { log, redactText } from "@repo/logger";
import { sendInvoiceEmail, type SendInvoiceEmailInput, type SendInvoiceEmailResult } from "@repo/auth/invoice-email";
import {
  formatInvoiceNumber,
  getIndianFiscalYear,
  getInvoiceConfig,
  isInvoicingEnabled,
  type InvoiceConfig,
} from "./invoice-config";
import {
  calculateInvoiceAmounts,
  formatIstDate,
  formatPaise,
  generateInvoicePdfBuffer,
  type InvoiceLineItem,
  type InvoicePdfData,
} from "./invoice-pdf";
import {
  downloadPrivateInvoicePdf,
  getSignedInvoiceDownloadUrl,
  uploadPrivateInvoicePdf,
} from "./invoice-storage";

const ELIGIBLE_PAYMENT_TYPES: readonly PaymentType[] = [
  "COIN_PURCHASE",
  "RECORDING_FEE",
  "REGISTRATION_FEE",
];

const MAX_AUTO_ATTEMPTS = 5;
const STALE_SENDING_MS = 5 * 60 * 1000;

export interface InvoiceEmailSender {
  (input: SendInvoiceEmailInput): Promise<SendInvoiceEmailResult>;
}

export interface InvoiceDependencies {
  config?: InvoiceConfig;
  emailSender?: InvoiceEmailSender;
  now?: () => Date;
}

export type EnsureInvoiceResult =
  | {
      status: "ready";
      invoiceId: string;
      invoiceNumber: string;
      invoiceStatus: InvoiceStatus;
      emailStatus: InvoiceEmailStatus;
      pdfGenerated: boolean;
      emailSentNow: boolean;
      emailError?: string;
    }
  | {
      status: "skipped";
      reason:
        | "invoicing_disabled"
        | "payment_not_found"
        | "payment_not_success"
        | "ineligible_payment"
        | "refund_payment"
        | "non_positive_amount";
    }
  | {
      status: "failed";
      invoiceId?: string;
      invoiceNumber?: string;
      error: string;
    };

export type UserInvoiceListItem = {
  id: string;
  invoiceNumber: string;
  orderId: string;
  paymentId: string | null;
  currency: string;
  grossAmount: number;
  taxAmount: number;
  totalAmount: number;
  status: InvoiceStatus;
  emailStatus: InvoiceEmailStatus;
  placeOfSupply: string | null;
  placeOfSupplySource: string | null;
  paymentType: PaymentType | null;
  description: string;
  createdAt: Date;
  pdfGeneratedAt: Date | null;
  emailSentAt: Date | null;
};

export type InvoiceDownloadResult =
  | {
      kind: "ok";
      invoice: Invoice;
      filename: string;
      pdfBuffer: Buffer;
    }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "pdf_unavailable" };

function buildPaymentDescription(payment: {
  type: PaymentType;
  amount: number;
  booking?: { teacher?: { name: string | null; language: string | null } | null } | null;
}): string {
  if (payment.type === "COIN_PURCHASE") {
    const coins = Math.max(1, Math.floor(payment.amount / 100));
    return `Wallet Coin Top-up (${coins} Coins)`;
  }
  if (payment.type === "RECORDING_FEE") {
    const teacherName = payment.booking?.teacher?.name?.trim();
    const lang = payment.booking?.teacher?.language?.trim();
    if (teacherName && lang) return `Class Recording Access - ${lang} (${teacherName})`;
    if (teacherName) return `Class Recording Access (${teacherName})`;
    return "Class Recording Access";
  }
  if (payment.type === "REGISTRATION_FEE") {
    return "Teacher Platform Registration Fee";
  }
  return "Language Metrics Service";
}

export function safeInvoiceFilename(invoiceNumber: string): string {
  return `invoice-${invoiceNumber.replaceAll("/", "-").replace(/[^a-zA-Z0-9_-]/g, "")}.pdf`;
}

function buildStoragePath(invoice: Pick<Invoice, "id" | "invoiceNumber" | "createdAt">): string {
  const fy = getIndianFiscalYear(invoice.createdAt);
  const safeNum = invoice.invoiceNumber.replaceAll("/", "-").replace(/[^a-zA-Z0-9_-]/g, "");
  return `${fy}/${safeNum}-${invoice.id}.pdf`;
}

function parseLineItems(raw: Prisma.JsonValue | null, fallback: InvoiceLineItem): InvoiceLineItem[] {
  if (!Array.isArray(raw) || raw.length === 0) return [fallback];
  const parsed: InvoiceLineItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.description !== "string") continue;
    parsed.push({
      description: rec.description,
      sacCode: typeof rec.sacCode === "string" ? rec.sacCode : fallback.sacCode,
      quantity: typeof rec.quantity === "number" ? rec.quantity : 1,
      unitPricePaise: typeof rec.unitPricePaise === "number" ? rec.unitPricePaise : fallback.unitPricePaise,
      taxablePaise: typeof rec.taxablePaise === "number" ? rec.taxablePaise : fallback.taxablePaise,
      taxPaise: typeof rec.taxPaise === "number" ? rec.taxPaise : fallback.taxPaise,
      totalPaise: typeof rec.totalPaise === "number" ? rec.totalPaise : fallback.totalPaise,
    });
  }
  return parsed.length > 0 ? parsed : [fallback];
}

function buildPdfDataFromInvoice(
  invoice: Invoice,
  config: InvoiceConfig,
  gatewayPaymentId: string | null,
  fallbackDescription: string,
): InvoicePdfData {
  const fallbackItem: InvoiceLineItem = {
    description: fallbackDescription,
    sacCode: invoice.sacCode ?? config.sacCode,
    quantity: 1,
    unitPricePaise: invoice.grossAmount,
    taxablePaise: invoice.grossAmount,
    taxPaise: invoice.taxAmount,
    totalPaise: invoice.totalAmount,
  };
  const lineItems = parseLineItems(invoice.lineItems, fallbackItem);
  const intraState = invoice.igstPct === 0 && (invoice.cgstPct > 0 || invoice.sgstPct > 0 || invoice.gstRatePct === 0);
  const cgstAmount = intraState ? Math.floor(invoice.taxAmount / 2) : 0;
  const sgstAmount = intraState ? invoice.taxAmount - cgstAmount : 0;
  const igstAmount = intraState ? 0 : invoice.taxAmount;

  return {
    invoiceNumber: invoice.invoiceNumber,
    issuedAt: invoice.createdAt,
    orderId: invoice.orderId,
    gatewayPaymentId,
    currency: invoice.currency || "INR",
    status: invoice.status === "DRAFT" || invoice.status === "PDF_FAILED" ? "ISSUED" : invoice.status,
    sellerName: config.sellerName,
    sellerGstin: config.sellerGstin,
    sellerPan: config.sellerPan,
    sellerPhone: config.sellerPhone,
    sellerEmail: config.sellerEmail,
    sellerAddress: config.sellerAddress,
    sellerState: config.sellerState,
    sacCode: invoice.sacCode ?? config.sacCode,
    gstRatePct: invoice.gstRatePct,
    payerName: invoice.payerName ?? "Customer",
    payerEmail: invoice.payerEmail,
    payerRole: invoice.payerRole,
    payerState: invoice.payerState,
    placeOfSupply: invoice.placeOfSupply ?? config.defaultPlaceOfSupply,
    placeOfSupplySource: invoice.placeOfSupplySource ?? "DEFAULT_FALLBACK",
    customerGstin: invoice.customerGstin,
    lineItems,
    tax: {
      grossAmount: invoice.grossAmount,
      taxAmount: invoice.taxAmount,
      totalAmount: invoice.totalAmount,
      cgstPct: invoice.cgstPct,
      sgstPct: invoice.sgstPct,
      igstPct: invoice.igstPct,
      cgstAmount,
      sgstAmount,
      igstAmount,
      intraState,
    },
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

function safeErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redactText(msg).slice(0, 500);
}

/**
 * Resolves billing state from the user's Student or Teacher profile,
 * falling back to `config.defaultPlaceOfSupply` and recording the source.
 */
function resolvePayerDetails(
  user: {
    id: string;
    email: string | null;
    role: UserRole;
    studentProfile: { name: string; billingState: string | null } | null;
    teacherProfile: { name: string; billingState: string | null } | null;
  },
  config: InvoiceConfig,
) {
  const profileName =
    user.role === "TEACHER"
      ? user.teacherProfile?.name ?? user.studentProfile?.name
      : user.studentProfile?.name ?? user.teacherProfile?.name;

  const profileStateRaw =
    user.role === "TEACHER"
      ? user.teacherProfile?.billingState ?? user.studentProfile?.billingState
      : user.studentProfile?.billingState ?? user.teacherProfile?.billingState;

  const trimmedState = profileStateRaw?.trim() || null;
  const placeOfSupply = trimmedState || config.defaultPlaceOfSupply;
  const placeOfSupplySource = trimmedState ? "USER_PROFILE" : "DEFAULT_FALLBACK";

  return {
    payerName: profileName?.trim() || "Customer",
    payerEmail: user.email?.trim() || null,
    payerRole: user.role,
    payerState: trimmedState,
    placeOfSupply,
    placeOfSupplySource,
  };
}

async function createOrFetchInvoiceRecord(
  payment: {
    id: string;
    userId: string;
    type: PaymentType;
    amount: number;
    gatewayOrderId: string | null;
    gatewayPaymentId: string | null;
    booking: { teacher: { name: string | null; language: string | null } | null } | null;
    user: {
      id: string;
      email: string | null;
      role: UserRole;
      studentProfile: { name: string; billingState: string | null } | null;
      teacherProfile: { name: string; billingState: string | null } | null;
    };
  },
  config: InvoiceConfig,
  now: Date,
): Promise<Invoice> {
  const orderId = payment.gatewayOrderId?.trim() || payment.id;

  const existing = await db.invoice.findFirst({
    where: { OR: [{ paymentId: payment.id }, { orderId }] },
  });
  if (existing) return existing;

  const payer = resolvePayerDetails(payment.user, config);
  const tax = calculateInvoiceAmounts({
    amountPaise: payment.amount,
    gstRatePct: config.gstRatePct,
    taxInclusive: config.pricesTaxInclusive,
    sellerState: config.sellerState,
    placeOfSupply: payer.placeOfSupply,
  });

  const description = buildPaymentDescription(payment);
  const lineItem: InvoiceLineItem = {
    description,
    sacCode: config.sacCode,
    quantity: 1,
    unitPricePaise: tax.grossAmount,
    taxablePaise: tax.grossAmount,
    taxPaise: tax.taxAmount,
    totalPaise: tax.totalAmount,
  };

  const fiscalYear = getIndianFiscalYear(now);

  try {
    return await db.$transaction(async (tx) => {
      const inside = await tx.invoice.findFirst({
        where: { OR: [{ paymentId: payment.id }, { orderId }] },
      });
      if (inside) return inside;

      const seq = await tx.invoiceSequence.upsert({
        where: { fiscalYear },
        create: { fiscalYear, lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
      });

      const invoiceNumber = formatInvoiceNumber(config.prefix, fiscalYear, seq.lastNumber);

      return tx.invoice.create({
        data: {
          invoiceNumber,
          orderId,
          paymentId: payment.id,
          userId: payment.userId,
          billingType: "B2C",
          currency: "INR",
          payerName: payer.payerName,
          payerEmail: payer.payerEmail,
          payerRole: payer.payerRole,
          payerState: payer.payerState,
          placeOfSupply: payer.placeOfSupply,
          placeOfSupplySource: payer.placeOfSupplySource,
          sacCode: config.sacCode,
          gstRatePct: config.gstRatePct,
          lineItems: [lineItem] as unknown as Prisma.InputJsonValue,
          grossAmount: tax.grossAmount,
          cgstPct: tax.cgstPct,
          sgstPct: tax.sgstPct,
          igstPct: tax.igstPct,
          taxAmount: tax.taxAmount,
          totalAmount: tax.totalAmount,
          status: "DRAFT",
          emailStatus: payer.payerEmail ? "PENDING" : "SKIPPED",
          createdAt: now,
        },
      });
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const winner = await db.invoice.findFirst({
        where: { OR: [{ paymentId: payment.id }, { orderId }] },
      });
      if (winner) return winner;
    }
    throw err;
  }
}

async function ensurePdfUploaded(
  invoice: Invoice,
  config: InvoiceConfig,
  gatewayPaymentId: string | null,
  fallbackDescription: string,
): Promise<{ invoice: Invoice; pdfBuffer: Buffer | null; generatedNow: boolean; error?: string }> {
  if (
    invoice.pdfStoragePath &&
    invoice.status !== "DRAFT" &&
    invoice.status !== "PDF_FAILED"
  ) {
    return { invoice, pdfBuffer: null, generatedNow: false };
  }

  try {
    const pdfData = buildPdfDataFromInvoice(invoice, config, gatewayPaymentId, fallbackDescription);
    const pdfBuffer = await generateInvoicePdfBuffer(pdfData);
    const storagePath = invoice.pdfStoragePath || buildStoragePath(invoice);
    await uploadPrivateInvoicePdf(storagePath, pdfBuffer);

    const updated = await db.invoice.update({
      where: { id: invoice.id },
      data: {
        pdfStoragePath: storagePath,
        pdfGeneratedAt: new Date(),
        status: "ISSUED",
        lastError: null,
        attempts: { increment: 1 },
      },
    });
    return { invoice: updated, pdfBuffer, generatedNow: true };
  } catch (err) {
    const error = safeErrorMessage(err);
    log.error("Invoice PDF generation/upload failed", {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      orderId: invoice.orderId,
      error,
    });
    await db.invoice
      .update({
        where: { id: invoice.id },
        data: {
          status: "PDF_FAILED",
          lastError: error,
          attempts: { increment: 1 },
        },
      })
      .catch(() => {});
    return { invoice, pdfBuffer: null, generatedNow: false, error };
  }
}

async function deliverInvoiceEmail(
  invoice: Invoice,
  config: InvoiceConfig,
  cachedPdf: Buffer | null,
  fallbackDescription: string,
  options: { forceResend?: boolean; emailSender?: InvoiceEmailSender; paymentReference?: string | null } = {},
): Promise<{ emailStatus: InvoiceEmailStatus; sentNow: boolean; error?: string }> {
  if (!invoice.payerEmail) {
    if (invoice.emailStatus !== "SKIPPED") {
      await db.invoice
        .update({ where: { id: invoice.id }, data: { emailStatus: "SKIPPED" } })
        .catch(() => {});
    }
    return { emailStatus: "SKIPPED", sentNow: false };
  }

  if (!invoice.pdfStoragePath) {
    return { emailStatus: invoice.emailStatus, sentNow: false, error: "PDF not generated yet" };
  }

  const staleCutoff = new Date(Date.now() - STALE_SENDING_MS);
  const claimWhere: Prisma.InvoiceWhereInput = options.forceResend
    ? {
        id: invoice.id,
        OR: [
          { emailStatus: { in: ["PENDING", "FAILED_EMAIL", "SENT", "SKIPPED"] } },
          { emailStatus: "SENDING", updatedAt: { lt: staleCutoff } },
        ],
      }
    : {
        id: invoice.id,
        OR: [
          { emailStatus: { in: ["PENDING", "FAILED_EMAIL"] } },
          { emailStatus: "SENDING", updatedAt: { lt: staleCutoff } },
        ],
      };

  const claimed = await db.invoice.updateMany({
    where: claimWhere,
    data: { emailStatus: "SENDING", attempts: { increment: 1 } },
  });

  if (claimed.count === 0) {
    return { emailStatus: invoice.emailStatus, sentNow: false };
  }

  try {
    const pdfBuffer = cachedPdf ?? (await downloadPrivateInvoicePdf(invoice.pdfStoragePath));
    const lineItems = parseLineItems(invoice.lineItems, {
      description: fallbackDescription,
      sacCode: invoice.sacCode ?? config.sacCode,
      quantity: 1,
      unitPricePaise: invoice.grossAmount,
      taxablePaise: invoice.grossAmount,
      taxPaise: invoice.taxAmount,
      totalPaise: invoice.totalAmount,
    });
    const description = lineItems[0]?.description ?? fallbackDescription;
    const sender = options.emailSender ?? sendInvoiceEmail;

    const sendRes = await sender({
      to: invoice.payerEmail,
      recipientName: invoice.payerName ?? "Customer",
      invoiceNumber: invoice.invoiceNumber,
      orderId: invoice.orderId,
      paymentReference: options.paymentReference ?? null,
      issuedDateText: formatIstDate(invoice.createdAt),
      totalFormatted: formatPaise(invoice.totalAmount, invoice.currency),
      description,
      sellerName: config.sellerName,
      pdfBuffer,
      pdfFilename: safeInvoiceFilename(invoice.invoiceNumber),
      from: config.emailFrom,
    });

    if (!sendRes.ok) {
      const errMsg = redactText(sendRes.error).slice(0, 500);
      await db.invoice.update({
        where: { id: invoice.id },
        data: { emailStatus: "FAILED_EMAIL", lastError: errMsg },
      });
      return { emailStatus: "FAILED_EMAIL", sentNow: false, error: errMsg };
    }

    await db.invoice.update({
      where: { id: invoice.id },
      data: { emailStatus: "SENT", emailSentAt: new Date(), lastError: null },
    });
    return { emailStatus: "SENT", sentNow: true };
  } catch (err) {
    const errMsg = safeErrorMessage(err);
    await db.invoice
      .update({
        where: { id: invoice.id },
        data: { emailStatus: "FAILED_EMAIL", lastError: errMsg },
      })
      .catch(() => {});
    return { emailStatus: "FAILED_EMAIL", sentNow: false, error: errMsg };
  }
}

/**
 * Idempotently creates the invoice record, generates and privately stores the
 * PDF, and sends the email once for a settled `Payment`.
 *
 * Safe to invoke multiple times concurrently; catches all errors and never
 * breaks payment settlement.
 */
export async function ensureInvoiceForPayment(
  paymentId: string,
  deps: InvoiceDependencies = {},
): Promise<EnsureInvoiceResult> {
  try {
    if (!deps.config && !isInvoicingEnabled()) {
      return { status: "skipped", reason: "invoicing_disabled" };
    }
    const config = deps.config ?? getInvoiceConfig();
    if (!config.enabled && !deps.config) {
      return { status: "skipped", reason: "invoicing_disabled" };
    }

    const payment = await db.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          select: {
            teacher: { select: { name: true, language: true } },
          },
        },
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            studentProfile: { select: { name: true, billingState: true } },
            teacherProfile: { select: { name: true, billingState: true } },
          },
        },
      },
    });

    if (!payment) return { status: "skipped", reason: "payment_not_found" };
    if (payment.status !== "SUCCESS") return { status: "skipped", reason: "payment_not_success" };
    if ((payment.gatewayPaymentId ?? "").startsWith("refund:")) {
      return { status: "skipped", reason: "refund_payment" };
    }
    if (!ELIGIBLE_PAYMENT_TYPES.includes(payment.type)) {
      return { status: "skipped", reason: "ineligible_payment" };
    }
    if (payment.amount <= 0) return { status: "skipped", reason: "non_positive_amount" };

    const now = deps.now ? deps.now() : new Date();
    const fallbackDescription = buildPaymentDescription(payment);
    const invoice = await createOrFetchInvoiceRecord(payment, config, now);

    const pdfRes = await ensurePdfUploaded(
      invoice,
      config,
      payment.gatewayPaymentId,
      fallbackDescription,
    );
    if (pdfRes.error) {
      return {
        status: "failed",
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        error: pdfRes.error,
      };
    }

    const emailRes = await deliverInvoiceEmail(
      pdfRes.invoice,
      config,
      pdfRes.pdfBuffer,
      fallbackDescription,
      { emailSender: deps.emailSender, paymentReference: payment.gatewayPaymentId },
    );

    if (emailRes.error) {
      return {
        status: "ready",
        invoiceId: pdfRes.invoice.id,
        invoiceNumber: pdfRes.invoice.invoiceNumber,
        invoiceStatus: pdfRes.invoice.status,
        emailStatus: emailRes.emailStatus,
        pdfGenerated: pdfRes.generatedNow,
        emailSentNow: false,
        emailError: emailRes.error,
      };
    }

    return {
      status: "ready",
      invoiceId: pdfRes.invoice.id,
      invoiceNumber: pdfRes.invoice.invoiceNumber,
      invoiceStatus: pdfRes.invoice.status,
      emailStatus: emailRes.emailStatus,
      pdfGenerated: pdfRes.generatedNow,
      emailSentNow: emailRes.sentNow,
      ...(emailRes.error ? { emailError: emailRes.error } : {}),
    };
  } catch (err) {
    const error = safeErrorMessage(err);
    log.error("ensureInvoiceForPayment failed", { paymentId, error });
    return { status: "failed", error };
  }
}

/** Retries PDF generation and/or email delivery for an existing invoice (or forces resend). */
export async function retryInvoiceById(
  invoiceId: string,
  options: { forceResendEmail?: boolean; deps?: InvoiceDependencies } = {},
): Promise<EnsureInvoiceResult> {
  const deps = options.deps ?? {};
  try {
    if (!deps.config && !isInvoicingEnabled()) {
      return { status: "skipped", reason: "invoicing_disabled" };
    }
    const config = deps.config ?? getInvoiceConfig();

    const invoice = await db.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        payment: {
          select: {
            id: true,
            type: true,
            amount: true,
            gatewayPaymentId: true,
            booking: { select: { teacher: { select: { name: true, language: true } } } },
          },
        },
      },
    });
    if (!invoice) {
      return { status: "failed", error: "Invoice not found" };
    }

    const fallbackDescription = invoice.payment
      ? buildPaymentDescription(invoice.payment)
      : "Language Metrics Service";

    const pdfRes = await ensurePdfUploaded(
      invoice,
      config,
      invoice.payment?.gatewayPaymentId ?? null,
      fallbackDescription,
    );
    if (pdfRes.error) {
      return {
        status: "failed",
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        error: pdfRes.error,
      };
    }

    const emailRes = await deliverInvoiceEmail(
      pdfRes.invoice,
      config,
      pdfRes.pdfBuffer,
      fallbackDescription,
      {
        forceResend: options.forceResendEmail,
        emailSender: deps.emailSender,
        paymentReference: invoice.payment?.gatewayPaymentId ?? null,
      },
    );

    return {
      status: "ready",
      invoiceId: pdfRes.invoice.id,
      invoiceNumber: pdfRes.invoice.invoiceNumber,
      invoiceStatus: pdfRes.invoice.status,
      emailStatus: emailRes.emailStatus,
      pdfGenerated: pdfRes.generatedNow,
      emailSentNow: emailRes.sentNow,
      ...(emailRes.error ? { emailError: emailRes.error } : {}),
    };
  } catch (err) {
    const error = safeErrorMessage(err);
    log.error("retryInvoiceById failed", { invoiceId, error });
    return { status: "failed", invoiceId, error };
  }
}

/**
 * Cron safety net:
 * 1. Finds settled `Payment` rows (`status = "SUCCESS"`) that have no `Invoice`.
 * 2. Retries existing invoices stuck in `DRAFT`, `PDF_FAILED`, `PENDING`,
 *    `FAILED_EMAIL`, or stale `SENDING` within the budget.
 */
export async function processPendingInvoices(
  options: { limit?: number; budgetMs?: number; deps?: InvoiceDependencies } = {},
): Promise<{ createdOrChecked: number; retried: number; skipped: boolean }> {
  const deps = options.deps ?? {};
  if (!deps.config && !isInvoicingEnabled()) {
    return { createdOrChecked: 0, retried: 0, skipped: true };
  }

  const limit = options.limit ?? 20;
  const budgetMs = options.budgetMs ?? 12_000;
  const deadline = Date.now() + budgetMs;

  let createdOrChecked = 0;
  let retried = 0;

  const missingPayments = await db.payment.findMany({
    where: {
      status: "SUCCESS",
      type: { in: [...ELIGIBLE_PAYMENT_TYPES] },
      amount: { gt: 0 },
      invoice: { is: null },
      NOT: { gatewayPaymentId: { startsWith: "refund:" } },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });

  for (const p of missingPayments) {
    if (Date.now() >= deadline) break;
    await ensureInvoiceForPayment(p.id, deps);
    createdOrChecked += 1;
  }

  const staleCutoff = new Date(Date.now() - STALE_SENDING_MS);
  const pendingInvoices = await db.invoice.findMany({
    where: {
      attempts: { lt: MAX_AUTO_ATTEMPTS },
      OR: [
        { status: { in: ["DRAFT", "PDF_FAILED"] } },
        { emailStatus: { in: ["PENDING", "FAILED_EMAIL"] } },
        { emailStatus: "SENDING", updatedAt: { lt: staleCutoff } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true, paymentId: true },
  });

  for (const inv of pendingInvoices) {
    if (Date.now() >= deadline) break;
    if (inv.paymentId) {
      await ensureInvoiceForPayment(inv.paymentId, deps);
    } else {
      await retryInvoiceById(inv.id, { deps });
    }
    retried += 1;
  }

  return { createdOrChecked, retried, skipped: false };
}

/** Lists invoices belonging strictly to `userId` (most recent first). */
export async function getUserInvoices(userId: string): Promise<UserInvoiceListItem[]> {
  const rows = await db.invoice.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      payment: {
        select: {
          type: true,
          amount: true,
          booking: { select: { teacher: { select: { name: true, language: true } } } },
        },
      },
    },
  });

  return rows.map((inv) => {
    const parsed = parseLineItems(inv.lineItems, {
      description: inv.payment
        ? buildPaymentDescription(inv.payment)
        : "Language Metrics Payment",
      sacCode: inv.sacCode ?? "",
      quantity: 1,
      unitPricePaise: inv.grossAmount,
      taxablePaise: inv.grossAmount,
      taxPaise: inv.taxAmount,
      totalPaise: inv.totalAmount,
    });
    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      orderId: inv.orderId,
      paymentId: inv.paymentId,
      currency: inv.currency,
      grossAmount: inv.grossAmount,
      taxAmount: inv.taxAmount,
      totalAmount: inv.totalAmount,
      status: inv.status,
      emailStatus: inv.emailStatus,
      placeOfSupply: inv.placeOfSupply,
      placeOfSupplySource: inv.placeOfSupplySource,
      paymentType: inv.payment?.type ?? null,
      description: parsed[0]?.description ?? "Language Metrics Payment",
      createdAt: inv.createdAt,
      pdfGeneratedAt: inv.pdfGeneratedAt,
      emailSentAt: inv.emailSentAt,
    };
  });
}

async function loadPdfForInvoice(
  invoice: Invoice,
  deps: InvoiceDependencies = {},
): Promise<Buffer | null> {
  let current = invoice;
  if (!current.pdfStoragePath || current.status === "DRAFT" || current.status === "PDF_FAILED") {
    if (!current.paymentId) return null;
    await ensureInvoiceForPayment(current.paymentId, deps);
    const reloaded = await db.invoice.findUnique({ where: { id: invoice.id } });
    if (!reloaded || !reloaded.pdfStoragePath) return null;
    current = reloaded;
  }
  if (!current.pdfStoragePath) return null;
  return downloadPrivateInvoicePdf(current.pdfStoragePath);
}

/** Downloads invoice PDF only after verifying `invoice.userId === userId`. */
export async function getUserInvoiceDownload(
  invoiceId: string,
  userId: string,
  deps: InvoiceDependencies = {},
): Promise<InvoiceDownloadResult> {
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) return { kind: "not_found" };
  if (invoice.userId !== userId) return { kind: "forbidden" };

  try {
    const pdfBuffer = await loadPdfForInvoice(invoice, deps);
    if (!pdfBuffer) return { kind: "pdf_unavailable" };
    return {
      kind: "ok",
      invoice,
      filename: safeInvoiceFilename(invoice.invoiceNumber),
      pdfBuffer,
    };
  } catch (err) {
    log.error("Failed loading user invoice PDF", { invoiceId, userId, error: safeErrorMessage(err) });
    return { kind: "pdf_unavailable" };
  }
}

/** Downloads invoice PDF for authorized admins. */
export async function getAdminInvoiceDownload(
  invoiceId: string,
  deps: InvoiceDependencies = {},
): Promise<InvoiceDownloadResult> {
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) return { kind: "not_found" };

  try {
    const pdfBuffer = await loadPdfForInvoice(invoice, deps);
    if (!pdfBuffer) return { kind: "pdf_unavailable" };
    return {
      kind: "ok",
      invoice,
      filename: safeInvoiceFilename(invoice.invoiceNumber),
      pdfBuffer,
    };
  } catch (err) {
    log.error("Failed loading admin invoice PDF", { invoiceId, error: safeErrorMessage(err) });
    return { kind: "pdf_unavailable" };
  }
}

/** Returns a short-lived signed download URL for an owned or admin-requested invoice. */
export async function getInvoiceSignedUrl(
  invoiceId: string,
  options: { userId?: string; expiresInSeconds?: number } = {},
): Promise<
  | { kind: "ok"; url: string | null; invoiceNumber: string }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "pdf_unavailable" }
> {
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) return { kind: "not_found" };
  if (options.userId && invoice.userId !== options.userId) return { kind: "forbidden" };
  if (!invoice.pdfStoragePath) return { kind: "pdf_unavailable" };

  const url = await getSignedInvoiceDownloadUrl(invoice.pdfStoragePath, options.expiresInSeconds);
  return { kind: "ok", url, invoiceNumber: invoice.invoiceNumber };
}
