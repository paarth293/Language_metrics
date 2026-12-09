import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { state, mockDb } = vi.hoisted(() => {
  class MockPrismaKnownError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  }

  const storage = new Map<string, Buffer>();
  const users = new Map<string, {
    id: string;
    email: string;
    role: "STUDENT" | "TEACHER" | "ADMIN";
    studentProfile: { name: string; billingState: string | null } | null;
    teacherProfile: { name: string; billingState: string | null } | null;
  }>();
  const payments = new Map<string, {
    id: string;
    userId: string;
    bookingId: string | null;
    type: "COIN_PURCHASE" | "RECORDING_FEE" | "REGISTRATION_FEE" | "BOOKING";
    amount: number;
    status: "PENDING" | "SUCCESS" | "FAILED" | "REFUNDED";
    gatewayOrderId: string | null;
    gatewayPaymentId: string | null;
    createdAt: Date;
    booking?: { teacher: { name: string | null; language: string | null } | null } | null;
  }>();
  const orders = new Map<string, {
    id: string;
    orderId: string;
    userId: string;
    amount: number;
    currency: string;
    status: string;
    receipt: string | null;
    paymentId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>();
  const sequences = new Map<string, { fiscalYear: string; lastNumber: number; updatedAt: Date }>();
  const invoices = new Map<string, {
    id: string;
    invoiceNumber: string;
    orderId: string;
    paymentId: string | null;
    userId: string;
    billingType: "B2C" | "B2B";
    customerGstin: string | null;
    currency: string;
    payerName: string | null;
    payerEmail: string | null;
    payerRole: "STUDENT" | "TEACHER" | "ADMIN" | null;
    payerState: string | null;
    placeOfSupply: string | null;
    placeOfSupplySource: string | null;
    sacCode: string | null;
    gstRatePct: number;
    lineItems: unknown;
    grossAmount: number;
    cgstPct: number;
    sgstPct: number;
    igstPct: number;
    taxAmount: number;
    totalAmount: number;
    status: "DRAFT" | "PDF_FAILED" | "ISSUED" | "PAID" | "CANCELLED" | "CREDIT_NOTE";
    pdfUrl: string | null;
    pdfStoragePath: string | null;
    pdfGeneratedAt: Date | null;
    emailStatus: "PENDING" | "SENDING" | "SENT" | "FAILED_EMAIL" | "SKIPPED";
    emailSentAt: Date | null;
    attempts: number;
    lastError: string | null;
    creditNoteNumber: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>();

  const state = {
    storage,
    users,
    payments,
    orders,
    sequences,
    invoices,
    emailCalls: [] as Array<Record<string, unknown>>,
    nextInvoiceError: null as Error | null,
    nextUploadError: null as Error | null,
    nextEmailResult: { ok: true as boolean, error: undefined as string | undefined, messageId: "msg_123" as string | undefined },
    forceDuplicateOnCreate: false,
    credits: [] as Array<Record<string, unknown>>,
  };

  function matchesStatuses(value: string, cond: unknown): boolean {
    if (typeof cond === "string") return value === cond;
    if (cond && typeof cond === "object" && "in" in cond && Array.isArray((cond as { in: string[] }).in)) {
      return (cond as { in: string[] }).in.includes(value);
    }
    return false;
  }

  const mockDb = {
  Prisma: {
    PrismaClientKnownRequestError: MockPrismaKnownError,
  },
  $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const seqSnapshot = new Map(
      [...state.sequences.entries()].map(([k, v]) => [k, { ...v }]),
    );
    try {
      return await fn(mockDb);
    } catch (err) {
      // Mimic PostgreSQL transaction rollback of sequence increments on error (e.g. P2002).
      state.sequences.clear();
      for (const [k, v] of seqSnapshot) state.sequences.set(k, v);
      throw err;
    }
  },
  paymentOrder: {
    findUnique: async ({ where }: { where: { orderId?: string; id?: string } }) => {
      for (const o of state.orders.values()) {
        if ((where.orderId && o.orderId === where.orderId) || (where.id && o.id === where.id)) {
          return o;
        }
      }
      return null;
    },
    updateMany: async ({ where, data }: { where: { id?: string; orderId?: string; status?: { in?: string[] } }; data: Record<string, unknown> }) => {
      let count = 0;
      for (const o of state.orders.values()) {
        if (where.id && o.id !== where.id) continue;
        if (where.orderId && o.orderId !== where.orderId) continue;
        if (where.status?.in && !where.status.in.includes(o.status)) continue;
        Object.assign(o, data, { updatedAt: new Date() });
        count += 1;
      }
      return { count };
    },
    findMany: async () => [],
  },
  classSession: {
    findFirst: async ({ where }: { where: { id: string } }) => {
      if (where.id === "22222222-2222-4222-8222-222222222222") {
        return { id: where.id, bookingId: "booking-rec-1", isRecordingPaid: false };
      }
      return null;
    },
    updateMany: async () => ({ count: 1 }),
  },
  payment: {
    create: async ({ data }: { data: {
      userId: string;
      bookingId?: string | null;
      type: "COIN_PURCHASE" | "RECORDING_FEE" | "REGISTRATION_FEE" | "BOOKING";
      amount: number;
      status: "PENDING" | "SUCCESS" | "FAILED" | "REFUNDED";
      gatewayOrderId?: string | null;
      gatewayPaymentId?: string | null;
    } }) => {
      const id = `pay-uuid-${state.payments.size + 1}`;
      const row = {
        id,
        userId: data.userId,
        bookingId: data.bookingId ?? null,
        type: data.type,
        amount: data.amount,
        status: data.status,
        gatewayOrderId: data.gatewayOrderId ?? null,
        gatewayPaymentId: data.gatewayPaymentId ?? null,
        createdAt: new Date(),
        booking: data.bookingId ? { teacher: { name: "Prof. Ananya", language: "Spanish" } } : null,
      };
      state.payments.set(id, row);
      return row;
    },
    findUnique: async ({ where }: { where: { id?: string; gatewayOrderId?: string } }) => {
      let found = null;
      if (where.id) found = state.payments.get(where.id) ?? null;
      else if (where.gatewayOrderId) {
        found = [...state.payments.values()].find((p) => p.gatewayOrderId === where.gatewayOrderId) ?? null;
      }
      if (!found) return null;
      const user = state.users.get(found.userId);
      return {
        ...found,
        user: user ?? {
          id: found.userId,
          email: null,
          role: "STUDENT" as const,
          studentProfile: null,
          teacherProfile: null,
        },
      };
    },
    findMany: async ({ where, take }: { where: Record<string, unknown>; take?: number }) => {
      const out = [...state.payments.values()].filter((p) => {
        if (where.status && p.status !== where.status) return false;
        if (where.invoice && (where.invoice as { is: null }).is === null) {
          const hasInv = [...state.invoices.values()].some((i) => i.paymentId === p.id);
          if (hasInv) return false;
        }
        if ((p.gatewayPaymentId ?? "").startsWith("refund:")) return false;
        return p.amount > 0;
      });
      return typeof take === "number" ? out.slice(0, take) : out;
    },
  },
  invoiceSequence: {
    upsert: async ({ where, create, update }: {
      where: { fiscalYear: string };
      create: { fiscalYear: string; lastNumber: number };
      update: { lastNumber: { increment: number } };
    }) => {
      const existing = state.sequences.get(where.fiscalYear);
      if (existing) {
        existing.lastNumber += update.lastNumber.increment;
        existing.updatedAt = new Date();
        return existing;
      }
      const created = { fiscalYear: create.fiscalYear, lastNumber: create.lastNumber, updatedAt: new Date() };
      state.sequences.set(where.fiscalYear, created);
      return created;
    },
  },
  invoice: {
    findFirst: async ({ where }: { where: { OR?: Array<{ paymentId?: string; orderId?: string }> } }) => {
      for (const inv of state.invoices.values()) {
        for (const cond of where.OR ?? []) {
          if (cond.paymentId && inv.paymentId === cond.paymentId) return inv;
          if (cond.orderId && inv.orderId === cond.orderId) return inv;
        }
      }
      return null;
    },
    findUnique: async ({ where, include }: { where: { id?: string; paymentId?: string }; include?: Record<string, unknown> }) => {
      let inv = null;
      if (where.id) inv = state.invoices.get(where.id) ?? null;
      else if (where.paymentId) inv = [...state.invoices.values()].find((i) => i.paymentId === where.paymentId) ?? null;
      if (!inv) return null;
      if (include?.payment) {
        const pay = inv.paymentId ? state.payments.get(inv.paymentId) ?? null : null;
        return { ...inv, payment: pay };
      }
      return inv;
    },
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      return [...state.invoices.values()]
        .filter((inv) => {
          if (where.userId && inv.userId !== where.userId) return false;
          if (where.attempts && typeof (where.attempts as { lt?: number }).lt === "number") {
            if (inv.attempts >= (where.attempts as { lt: number }).lt) return false;
          }
          if (Array.isArray(where.OR)) {
            return where.OR.some((clause: Record<string, unknown>) => {
              if (clause.status && matchesStatuses(inv.status, clause.status)) return true;
              if (clause.emailStatus) {
                if (!matchesStatuses(inv.emailStatus, clause.emailStatus)) return false;
                if (clause.updatedAt && typeof (clause.updatedAt as { lt?: Date }).lt === "object") {
                  return inv.updatedAt < (clause.updatedAt as { lt: Date }).lt;
                }
                return true;
              }
              return false;
            });
          }
          return true;
        })
        .map((inv) => ({
          ...inv,
          payment: inv.paymentId ? state.payments.get(inv.paymentId) ?? null : null,
        }));
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      if (state.nextInvoiceError) {
        const err = state.nextInvoiceError;
        state.nextInvoiceError = null;
        throw err;
      }
      if (state.forceDuplicateOnCreate) {
        state.forceDuplicateOnCreate = false;
        // Simulate concurrent winner committing first, then losing call hits P2002.
        throw new MockPrismaKnownError("Unique constraint failed on Invoice_paymentId_key", "P2002");
      }
      for (const inv of state.invoices.values()) {
        if (inv.paymentId === data.paymentId || inv.orderId === data.orderId) {
          throw new MockPrismaKnownError("Unique constraint failed", "P2002");
        }
      }
      const id = `inv-uuid-${state.invoices.size + 1}`;
      const row = {
        id,
        invoiceNumber: data.invoiceNumber as string,
        orderId: data.orderId as string,
        paymentId: (data.paymentId as string | null) ?? null,
        userId: data.userId as string,
        billingType: (data.billingType as "B2C" | "B2B") ?? "B2C",
        customerGstin: (data.customerGstin as string | null) ?? null,
        currency: (data.currency as string) ?? "INR",
        payerName: (data.payerName as string | null) ?? null,
        payerEmail: (data.payerEmail as string | null) ?? null,
        payerRole: (data.payerRole as "STUDENT" | "TEACHER" | "ADMIN" | null) ?? null,
        payerState: (data.payerState as string | null) ?? null,
        placeOfSupply: (data.placeOfSupply as string | null) ?? null,
        placeOfSupplySource: (data.placeOfSupplySource as string | null) ?? null,
        sacCode: (data.sacCode as string | null) ?? null,
        gstRatePct: (data.gstRatePct as number) ?? 0,
        lineItems: data.lineItems ?? null,
        grossAmount: data.grossAmount as number,
        cgstPct: data.cgstPct as number,
        sgstPct: data.sgstPct as number,
        igstPct: data.igstPct as number,
        taxAmount: data.taxAmount as number,
        totalAmount: data.totalAmount as number,
        status: (data.status as "DRAFT" | "PDF_FAILED" | "ISSUED" | "PAID") ?? "DRAFT",
        pdfUrl: null,
        pdfStoragePath: null,
        pdfGeneratedAt: null,
        emailStatus: (data.emailStatus as "PENDING" | "SENDING" | "SENT" | "FAILED_EMAIL" | "SKIPPED") ?? "PENDING",
        emailSentAt: null,
        attempts: 0,
        lastError: null,
        creditNoteNumber: null,
        createdAt: (data.createdAt as Date) ?? new Date(),
        updatedAt: new Date(),
      };
      state.invoices.set(id, row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const inv = state.invoices.get(where.id);
      if (!inv) throw new Error("Invoice not found");
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === "object" && "increment" in v) {
          (inv as Record<string, unknown>)[k] = Number((inv as Record<string, unknown>)[k] ?? 0) + Number((v as { increment: number }).increment);
        } else {
          (inv as Record<string, unknown>)[k] = v;
        }
      }
      inv.updatedAt = new Date();
      return inv;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0;
      for (const inv of state.invoices.values()) {
        if (where.id && inv.id !== where.id) continue;
        if (Array.isArray(where.OR)) {
          const matched = where.OR.some((clause: Record<string, unknown>) => {
            if (!clause.emailStatus) return false;
            if (!matchesStatuses(inv.emailStatus, clause.emailStatus)) return false;
            if (clause.updatedAt && typeof (clause.updatedAt as { lt?: Date }).lt === "object") {
              return inv.updatedAt < (clause.updatedAt as { lt: Date }).lt;
            }
            return true;
          });
          if (!matched) continue;
        }
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === "object" && "increment" in v) {
            (inv as Record<string, unknown>)[k] = Number((inv as Record<string, unknown>)[k] ?? 0) + Number((v as { increment: number }).increment);
          } else {
            (inv as Record<string, unknown>)[k] = v;
          }
        }
        inv.updatedAt = new Date();
        count += 1;
      }
      return { count };
    },
  },
  };

  return { state, mockDb };
});

vi.mock("@repo/database", () => ({
  db: mockDb,
  Prisma: mockDb.Prisma,
  credit: async (arg: Record<string, unknown>) => {
    state.credits.push(arg);
  },
}));

vi.mock("./invoice-storage", () => ({
  uploadPrivateInvoicePdf: async (key: string, buf: Buffer) => {
    if (state.nextUploadError) {
      const err = state.nextUploadError;
      state.nextUploadError = null;
      throw err;
    }
    state.storage.set(key, buf);
    return key;
  },
  downloadPrivateInvoicePdf: async (key: string) => {
    const buf = state.storage.get(key);
    if (!buf) throw new Error(`Missing PDF in storage: ${key}`);
    return buf;
  },
  getSignedInvoiceDownloadUrl: async (key: string, ttl = 120) => {
    if (!state.storage.has(key)) return null;
    const bounded = Math.min(300, Math.max(30, ttl));
    return `https://signed.example.test/${key}?ttl=${bounded}`;
  },
}));

vi.mock("@repo/auth/invoice-email", () => ({
  sendInvoiceEmail: async (input: Record<string, unknown>) => {
    state.emailCalls.push(input);
    if (!state.nextEmailResult.ok) {
      return { ok: false, error: state.nextEmailResult.error || "Resend error" };
    }
    return { ok: true, messageId: state.nextEmailResult.messageId };
  },
}));

import { getIndianFiscalYear } from "./invoice-config";
import { calculateInvoiceAmounts, generateInvoicePdfBuffer } from "./invoice-pdf";
import {
  ensureInvoiceForPayment,
  getUserInvoiceDownload,
  getUserInvoices,
  processPendingInvoices,
  retryInvoiceById,
} from "./invoices";
import { settlePayment } from "./coin-payments";
import { settleRecordingPayment } from "./recording-payments";
import { extractPdfText } from "./invoice-pdf.test-utils";

function setValidInvoiceEnv(overrides: Record<string, string> = {}) {
  vi.stubEnv("INVOICE_ENABLED", "true");
  vi.stubEnv("INVOICE_PREFIX", "LM");
  vi.stubEnv("INVOICE_SELLER_NAME", "Language Metrics Test Pvt Ltd");
  vi.stubEnv("INVOICE_SELLER_GSTIN", "29ABCDE1234F1Z5");
  vi.stubEnv("INVOICE_SELLER_ADDRESS", "42 Residency Road, Bengaluru 560025");
  vi.stubEnv("INVOICE_SELLER_STATE", "Karnataka");
  vi.stubEnv("INVOICE_SAC_CODE", "999293");
  vi.stubEnv("INVOICE_GST_RATE_PCT", "18");
  vi.stubEnv("INVOICE_PRICES_TAX_INCLUSIVE", "true");
  vi.stubEnv("INVOICE_DEFAULT_PLACE_OF_SUPPLY", "Karnataka");
  vi.stubEnv("INVOICE_EMAIL_FROM", "Language Metrics <invoices@languagemetrics.in>");
  vi.stubEnv("INVOICE_STORAGE_BUCKET", "private-invoices");
  vi.stubEnv("INVOICE_STORAGE_PROVIDER", "supabase");
  vi.stubEnv("RESEND_API_KEY", "re_test_123");
  for (const [k, v] of Object.entries(overrides)) {
    vi.stubEnv(k, v);
  }
}

beforeEach(() => {
  state.storage.clear();
  state.users.clear();
  state.payments.clear();
  state.orders.clear();
  state.sequences.clear();
  state.invoices.clear();
  state.emailCalls = [];
  state.nextInvoiceError = null;
  state.nextUploadError = null;
  state.nextEmailResult = { ok: true, error: undefined, messageId: "msg_123" };
  state.forceDuplicateOnCreate = false;
  state.credits = [];
  setValidInvoiceEnv();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GST tax calculation and Indian financial year", () => {
  it("computes tax-inclusive intra-state CGST + SGST and inter-state IGST with exact paise totals", () => {
    const intra = calculateInvoiceAmounts({
      amountPaise: 118_000, // INR 1,180.00
      gstRatePct: 18,
      taxInclusive: true,
      sellerState: "Karnataka",
      placeOfSupply: "karnataka ",
    });
    expect(intra).toEqual({
      grossAmount: 100_000,
      taxAmount: 18_000,
      totalAmount: 118_000,
      cgstPct: 9,
      sgstPct: 9,
      igstPct: 0,
      cgstAmount: 9_000,
      sgstAmount: 9_000,
      igstAmount: 0,
      intraState: true,
    });

    const inter = calculateInvoiceAmounts({
      amountPaise: 118_000,
      gstRatePct: 18,
      taxInclusive: true,
      sellerState: "Karnataka",
      placeOfSupply: "Maharashtra",
    });
    expect(inter).toEqual({
      grossAmount: 100_000,
      taxAmount: 18_000,
      totalAmount: 118_000,
      cgstPct: 0,
      sgstPct: 0,
      igstPct: 18,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 18_000,
      intraState: false,
    });
  });

  it("rolls over Indian Financial Year cleanly at midnight IST (March 31 -> April 1)", () => {
    const beforeMidnightIst = new Date("2026-03-31T18:29:59Z"); // 23:59:59 IST Mar 31
    const afterMidnightIst = new Date("2026-03-31T18:30:00Z"); // 00:00:00 IST Apr 1
    expect(getIndianFiscalYear(beforeMidnightIst)).toBe("2025-26");
    expect(getIndianFiscalYear(afterMidnightIst)).toBe("2026-27");
  });
});

describe("PDF generation with embedded-font safety", () => {
  it("renders valid %PDF- bytes and sanitizes emojis cleanly while keeping the rupee sign", async () => {
    const tax = calculateInvoiceAmounts({
      amountPaise: 50_000,
      gstRatePct: 18,
      taxInclusive: true,
      sellerState: "Karnataka",
      placeOfSupply: "Karnataka",
    });
    const buf = await generateInvoicePdfBuffer({
      invoiceNumber: "LM/2026-27/000001",
      issuedAt: new Date("2026-05-15T10:00:00Z"),
      orderId: "coins_500_abc123",
      gatewayPaymentId: "cf_pay_999",
      currency: "INR",
      status: "ISSUED",
      sellerName: "Language Metrics Test Pvt Ltd",
      sellerGstin: "29ABCDE1234F1Z5",
      sellerAddress: "42 Residency Road, Bengaluru",
      sellerState: "Karnataka",
      sacCode: "999293",
      gstRatePct: 18,
      payerName: "Aarav 🎓 Sharma — ₹Test",
      payerEmail: "aarav@example.test",
      payerRole: "STUDENT",
      payerState: "Karnataka",
      placeOfSupply: "Karnataka",
      placeOfSupplySource: "USER_PROFILE",
      customerGstin: null,
      lineItems: [
        {
          description: "Wallet Coin Top-up (500 Coins)",
          sacCode: "999293",
          quantity: 1,
          unitPricePaise: tax.grossAmount,
          taxablePaise: tax.grossAmount,
          taxPaise: tax.taxAmount,
          totalPaise: tax.totalAmount,
        },
      ],
      tax,
    });

    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const text = await extractPdfText(buf);
    expect(text).toContain("TAX INVOICE");
    expect(text).toContain("LM/2026-27/000001");
    expect(text).toContain("29ABCDE1234F1Z5");
    expect(text).toContain("coins_500_abc123");
    expect(text).toContain("Wallet Coin Top-up (500 Coins)");
    expect(text).toContain("₹500.00");
    expect(text).toContain("CGST (9%)");
    expect(text).toContain("SGST (9%)");
  });
});

describe("End-to-end payment settlement -> invoice -> PDF -> email", () => {
  it("settles a Cashfree student coin purchase, creates sequential invoice, uploads PDF, and emails once", async () => {
    state.users.set("stu-1", {
      id: "stu-1",
      email: "student1@example.test",
      role: "STUDENT",
      studentProfile: { name: "Riya Verma", billingState: "Maharashtra" },
      teacherProfile: null,
    });
    state.orders.set("ord-1", {
      id: "ord-uuid-1",
      orderId: "coins_1000_order1",
      userId: "stu-1",
      amount: 1000,
      currency: "INR",
      status: "CREATED",
      receipt: "coins_1000_order1",
      paymentId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const settledPaymentId = await settlePayment(
      { id: "cf_pay_1", order_id: "coins_1000_order1", amount: 100_000, currency: "INR", status: "SUCCESS" },
      "stu-1",
    );
    expect(settledPaymentId).toBeTruthy();

    const fixedDate = new Date("2026-06-10T09:00:00Z");
    const first = await ensureInvoiceForPayment(settledPaymentId!, { now: () => fixedDate });
    expect(first).toMatchObject({
      status: "ready",
      invoiceNumber: "LM/2026-27/000001",
      invoiceStatus: "ISSUED",
      emailStatus: "SENT",
      pdfGenerated: true,
      emailSentNow: true,
    });

    const inv = [...state.invoices.values()][0]!;
    expect(inv.grossAmount + inv.taxAmount).toBe(100_000);
    expect(inv.totalAmount).toBe(100_000);
    expect(inv.igstPct).toBe(18); // Karnataka seller -> Maharashtra buyer
    expect(inv.cgstPct).toBe(0);
    expect(inv.placeOfSupply).toBe("Maharashtra");
    expect(inv.placeOfSupplySource).toBe("USER_PROFILE");
    expect(state.storage.get(inv.pdfStoragePath!)).toBeDefined();
    expect(state.emailCalls).toHaveLength(1);
    expect(state.emailCalls[0]).toMatchObject({
      to: "student1@example.test",
      invoiceNumber: "LM/2026-27/000001",
      totalFormatted: "INR 1,000.00",
    });

    // Repeat/concurrent trigger sends ZERO extra emails and keeps sequence at 1.
    const second = await ensureInvoiceForPayment(settledPaymentId!, { now: () => fixedDate });
    expect(second).toMatchObject({
      status: "ready",
      invoiceNumber: "LM/2026-27/000001",
      pdfGenerated: false,
      emailSentNow: false,
    });
    expect(state.invoices.size).toBe(1);
    expect(state.sequences.get("2026-27")?.lastNumber).toBe(1);
    expect(state.emailCalls).toHaveLength(1);
  });

  it("handles teacher payments and recording purchases, falling back when billingState is missing", async () => {
    state.users.set("stu-nostate", {
      id: "stu-nostate",
      email: "nostate@example.test",
      role: "STUDENT",
      studentProfile: { name: "Karan", billingState: null },
      teacherProfile: null,
    });
    const recId = "22222222-2222-4222-8222-222222222222";
    const orderId = `rec_${Buffer.from(recId.replaceAll("-", ""), "hex").toString("base64url")}_abcdef12`;
    state.orders.set("ord-rec", {
      id: "ord-uuid-rec",
      orderId,
      userId: "stu-nostate",
      amount: 299,
      currency: "INR",
      status: "CREATED",
      receipt: orderId,
      paymentId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const recPaymentId = await settleRecordingPayment(
      { id: "cf_rec_1", order_id: orderId, amount: 29_900, currency: "INR", status: "SUCCESS" },
      "stu-nostate",
    );
    expect(recPaymentId).toBeTruthy();

    const fixedDate = new Date("2026-06-11T09:00:00Z");
    const recRes = await ensureInvoiceForPayment(recPaymentId!, { now: () => fixedDate });
    expect(recRes).toMatchObject({ status: "ready", invoiceNumber: "LM/2026-27/000001" });

    const recInv = [...state.invoices.values()][0]!;
    expect(recInv.placeOfSupply).toBe("Karnataka");
    expect(recInv.placeOfSupplySource).toBe("DEFAULT_FALLBACK");
    expect(recInv.cgstPct).toBe(9);
    expect(recInv.sgstPct).toBe(9);
    expect(recInv.totalAmount).toBe(29_900);

    // Teacher payment next -> increments sequence sequentially to 000002.
    state.users.set("tea-1", {
      id: "tea-1",
      email: "teacher@example.test",
      role: "TEACHER",
      studentProfile: null,
      teacherProfile: { name: "Prof. Meera", billingState: "Delhi" },
    });
    const teaPay = await mockDb.payment.create({
      data: {
        userId: "tea-1",
        type: "REGISTRATION_FEE",
        amount: 59_000,
        status: "SUCCESS",
        gatewayOrderId: "tea_reg_1",
        gatewayPaymentId: "cf_tea_1",
      },
    });
    const teaRes = await ensureInvoiceForPayment(teaPay.id, { now: () => fixedDate });
    expect(teaRes).toMatchObject({
      status: "ready",
      invoiceNumber: "LM/2026-27/000002",
      emailStatus: "SENT",
    });
    const teaInv = [...state.invoices.values()].find((i) => i.paymentId === teaPay.id)!;
    expect(teaInv.payerRole).toBe("TEACHER");
    expect(teaInv.placeOfSupply).toBe("Delhi");
    expect(teaInv.igstPct).toBe(18);
  });

  it("handles P2002 race condition without skipping sequence numbers or duplicating invoices", async () => {
    state.users.set("stu-race", {
      id: "stu-race",
      email: "race@example.test",
      role: "STUDENT",
      studentProfile: { name: "Race User", billingState: "Karnataka" },
      teacherProfile: null,
    });
    const pay = await mockDb.payment.create({
      data: {
        userId: "stu-race",
        type: "COIN_PURCHASE",
        amount: 20_000,
        status: "SUCCESS",
        gatewayOrderId: "race_order_1",
        gatewayPaymentId: "cf_race_1",
      },
    });

    // Simulate winner row already inserted just before loser hits P2002 on create.
    const existingWinner = {
      id: "inv-winner-1",
      invoiceNumber: "LM/2026-27/000001",
      orderId: "race_order_1",
      paymentId: pay.id,
      userId: "stu-race",
      billingType: "B2C" as const,
      customerGstin: null,
      currency: "INR",
      payerName: "Race User",
      payerEmail: "race@example.test",
      payerRole: "STUDENT" as const,
      payerState: "Karnataka",
      placeOfSupply: "Karnataka",
      placeOfSupplySource: "USER_PROFILE",
      sacCode: "999293",
      gstRatePct: 18,
      lineItems: [],
      grossAmount: 16949,
      cgstPct: 9,
      sgstPct: 9,
      igstPct: 0,
      taxAmount: 3051,
      totalAmount: 20000,
      status: "DRAFT" as const,
      pdfUrl: null,
      pdfStoragePath: null,
      pdfGeneratedAt: null,
      emailStatus: "PENDING" as const,
      emailSentAt: null,
      attempts: 0,
      lastError: null,
      creditNoteNumber: null,
      createdAt: new Date("2026-06-15T09:00:00Z"),
      updatedAt: new Date("2026-06-15T09:00:00Z"),
    };
    state.forceDuplicateOnCreate = true;
    // Patch findFirst so pre-tx returns null once, then post-P2002 returns winner.
    const origFindFirst = mockDb.invoice.findFirst;
    let firstLookups = 0;
    mockDb.invoice.findFirst = async (args) => {
      firstLookups += 1;
      if (firstLookups <= 2) return null;
      state.invoices.set(existingWinner.id, existingWinner);
      return origFindFirst(args);
    };

    try {
      const res = await ensureInvoiceForPayment(pay.id, { now: () => new Date("2026-06-15T09:00:00Z") });
      expect(res).toMatchObject({ status: "ready", invoiceNumber: "LM/2026-27/000001", emailStatus: "SENT" });
      expect(state.sequences.get("2026-27")).toBeUndefined(); // rolled back sequence!
    } finally {
      mockDb.invoice.findFirst = origFindFirst;
    }
  });
});

describe("Failure resilience, cron recovery, and access control", () => {
  it("records FAILED_EMAIL when Resend fails, preserves Payment SUCCESS, and cron retries cleanly", async () => {
    state.users.set("stu-err", {
      id: "stu-err",
      email: "err@example.test",
      role: "STUDENT",
      studentProfile: { name: "Err User", billingState: "Karnataka" },
      teacherProfile: null,
    });
    const pay = await mockDb.payment.create({
      data: {
        userId: "stu-err",
        type: "COIN_PURCHASE",
        amount: 50_000,
        status: "SUCCESS",
        gatewayOrderId: "err_ord_1",
        gatewayPaymentId: "cf_err_1",
      },
    });

    state.nextEmailResult = { ok: false, error: "Resend temporary 503", messageId: undefined };
    const first = await ensureInvoiceForPayment(pay.id, { now: () => new Date("2026-06-20T09:00:00Z") });
    expect(first).toMatchObject({
      status: "ready",
      invoiceStatus: "ISSUED",
      emailStatus: "FAILED_EMAIL",
      emailSentNow: false,
      emailError: "Resend temporary 503",
    });
    expect(state.payments.get(pay.id)?.status).toBe("SUCCESS");

    const failedRetry = await retryInvoiceById((first as { invoiceId: string }).invoiceId, { forceResendEmail: true });
    expect(failedRetry).toMatchObject({
      status: "ready",
      emailStatus: "FAILED_EMAIL",
      emailSentNow: false,
      emailError: "Resend temporary 503",
    });

    // Second payment has SUCCESS but missed invoice completely + refund payment must be ignored.
    const missedPay = await mockDb.payment.create({
      data: {
        userId: "stu-err",
        type: "COIN_PURCHASE",
        amount: 30_000,
        status: "SUCCESS",
        gatewayOrderId: "missed_ord_2",
        gatewayPaymentId: "cf_missed_2",
      },
    });
    const refundPay = await mockDb.payment.create({
      data: {
        userId: "stu-err",
        type: "COIN_PURCHASE",
        amount: 30_000,
        status: "SUCCESS",
        gatewayOrderId: null,
        gatewayPaymentId: "refund:rf_1",
      },
    });
    expect(await ensureInvoiceForPayment(refundPay.id)).toEqual({
      status: "skipped",
      reason: "refund_payment",
    });

    // Recover Resend and invoke cron backfill + retry sweep.
    state.nextEmailResult = { ok: true, error: undefined, messageId: "msg_recovered" };
    const summary = await processPendingInvoices({ limit: 10, budgetMs: 10_000 });
    expect(summary).toEqual({ createdOrChecked: 1, retried: 1, skipped: false });

    const allInvs = [...state.invoices.values()];
    expect(allInvs).toHaveLength(2);
    expect(allInvs.every((i) => i.emailStatus === "SENT" && i.status === "ISSUED")).toBe(true);
    expect(allInvs.some((i) => i.paymentId === missedPay.id)).toBe(true);
    expect(allInvs.some((i) => i.paymentId === refundPay.id)).toBe(false);
  });

  it("marks PDF_FAILED cleanly if private storage throws and never fails payment settlement", async () => {
    state.users.set("stu-pdf-err", {
      id: "stu-pdf-err",
      email: "pdf@example.test",
      role: "STUDENT",
      studentProfile: { name: "PDF Err", billingState: "Karnataka" },
      teacherProfile: null,
    });
    const pay = await mockDb.payment.create({
      data: {
        userId: "stu-pdf-err",
        type: "COIN_PURCHASE",
        amount: 10_000,
        status: "SUCCESS",
        gatewayOrderId: "pdf_ord_1",
        gatewayPaymentId: "cf_pdf_1",
      },
    });

    state.nextUploadError = new Error("S3 bucket permission denied");
    const failed = await ensureInvoiceForPayment(pay.id, { now: () => new Date("2026-06-21T09:00:00Z") });
    expect(failed).toMatchObject({ status: "failed", error: "S3 bucket permission denied" });
    const inv = [...state.invoices.values()][0]!;
    expect(inv.status).toBe("PDF_FAILED");

    const retried = await retryInvoiceById(inv.id);
    expect(retried).toMatchObject({ status: "ready", invoiceStatus: "ISSUED", emailStatus: "SENT" });
  });

  it("enforces owner-only access on getUserInvoices and getUserInvoiceDownload", async () => {
    state.users.set("owner", {
      id: "owner",
      email: "owner@example.test",
      role: "STUDENT",
      studentProfile: { name: "Owner", billingState: "Karnataka" },
      teacherProfile: null,
    });
    const pay = await mockDb.payment.create({
      data: {
        userId: "owner",
        type: "COIN_PURCHASE",
        amount: 10_000,
        status: "SUCCESS",
        gatewayOrderId: "own_ord_1",
        gatewayPaymentId: "cf_own_1",
      },
    });
    const created = await ensureInvoiceForPayment(pay.id, { now: () => new Date("2026-06-22T09:00:00Z") });
    expect(created.status).toBe("ready");
    if (created.status !== "ready") throw new Error("expected ready");

    expect(await getUserInvoices("other-user")).toEqual([]);
    expect((await getUserInvoices("owner"))).toHaveLength(1);
    expect(await getUserInvoiceDownload("00000000-0000-0000-0000-000000000000", "owner")).toEqual({ kind: "not_found" });
    expect(await getUserInvoiceDownload(created.invoiceId, "other-user")).toEqual({ kind: "forbidden" });

    const ok = await getUserInvoiceDownload(created.invoiceId, "owner");
    expect(ok.kind).toBe("ok");
    if (ok.kind === "ok") {
      expect(ok.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    }
  });

  it("does nothing when INVOICE_ENABLED is unset or false and skips ineligible BOOKING rows", async () => {
    state.users.set("off-user", {
      id: "off-user",
      email: "off@example.test",
      role: "STUDENT",
      studentProfile: { name: "Off User", billingState: "Karnataka" },
      teacherProfile: null,
    });
    const pay = await mockDb.payment.create({
      data: {
        userId: "off-user",
        type: "COIN_PURCHASE",
        amount: 20_000,
        status: "SUCCESS",
        gatewayOrderId: "off_ord_1",
        gatewayPaymentId: "cf_off_1",
      },
    });

    for (const val of ["", "false"]) {
      vi.stubEnv("INVOICE_ENABLED", val);
      expect(await ensureInvoiceForPayment(pay.id)).toEqual({
        status: "skipped",
        reason: "invoicing_disabled",
      });
      expect(await processPendingInvoices({ limit: 10 })).toEqual({
        createdOrChecked: 0,
        retried: 0,
        skipped: true,
      });
      expect(state.invoices.size).toBe(0);
      expect(state.emailCalls).toHaveLength(0);
    }

    vi.stubEnv("INVOICE_ENABLED", "true");
    const bookingPay = await mockDb.payment.create({
      data: {
        userId: "off-user",
        type: "BOOKING",
        amount: 20_000,
        status: "SUCCESS",
        gatewayOrderId: null,
        gatewayPaymentId: null,
      },
    });
    expect(await ensureInvoiceForPayment(bookingPay.id)).toEqual({
      status: "skipped",
      reason: "ineligible_payment",
    });
  });
});

describe("Transaction-specific GST through the full invoice flow", () => {
  const stuState = (id: string, state_: string | null) =>
    state.users.set(id, {
      id,
      email: `${id}@example.test`,
      role: "STUDENT",
      studentProfile: { name: "Aarav Sharma", billingState: state_ },
      teacherProfile: null,
    });
  const topUp = (userId: string, amount: number, key: string) =>
    mockDb.payment.create({
      data: { userId, type: "COIN_PURCHASE", amount, status: "SUCCESS", gatewayOrderId: `coins_${key}`, gatewayPaymentId: `cf_${key}` },
    });
  const NOW = () => new Date("2026-12-01T05:30:00Z");

  it("wallet top-up is GST inclusive: Rs 100 collected -> Rs 84.75 + Rs 15.25, total Rs 100, even if INVOICE_PRICES_TAX_INCLUSIVE=false", async () => {
    // Before this change, "false" made the invoice add GST on top of what was collected.
    setValidInvoiceEnv({ INVOICE_PRICES_TAX_INCLUSIVE: "false" });
    stuState("stu-topup", "Maharashtra");
    const pay = await topUp("stu-topup", 10_000, "100_a");

    const res = await ensureInvoiceForPayment(pay.id, { now: NOW });
    expect(res).toMatchObject({ status: "ready", emailStatus: "SENT" });

    const inv = [...state.invoices.values()][0]!;
    expect([inv.grossAmount, inv.taxAmount, inv.totalAmount]).toEqual([8_475, 1_525, 10_000]);
    expect(inv.totalAmount).toBe(pay.amount); // invoice total == amount actually collected
    expect(inv.gstRatePct).toBe(18);
    expect(inv.lineItems).toEqual([
      expect.objectContaining({ description: "Wallet Coin Top-up", detail: "100 Coins", kind: "WALLET_TOPUP", pricingMethod: "INCLUSIVE", taxablePaise: 8_475, totalPaise: 10_000 }),
    ]);

    const text = await extractPdfText(state.storage.get(inv.pdfStoragePath!)!);
    for (const expected of ["Wallet Coin Top-up", "100 Coins", "\u20B984.75", "IGST (18%)", "\u20B915.25", "\u20B9100.00", "Rupees One Hundred Only"]) {
      expect(text, `missing "${expected}"`).toContain(expected);
    }
    expect(text).toContain("Payment Received\n\u20B9100.00");
    expect(text).toContain("Balance Due\n\u20B90.00");
    expect(state.emailCalls[0]).toMatchObject({ totalFormatted: "INR 100.00", description: "Wallet Coin Top-up (100 Coins)" });
  });

  it("uses CGST + SGST when the place of supply is the seller's state, and IGST otherwise", async () => {
    stuState("stu-intra", "Karnataka");
    stuState("stu-inter", "Maharashtra");
    const intra = await topUp("stu-intra", 10_000, "intra_a");
    const inter = await topUp("stu-inter", 10_000, "inter_a");
    await ensureInvoiceForPayment(intra.id, { now: NOW });
    await ensureInvoiceForPayment(inter.id, { now: NOW });

    const byUser = (id: string) => [...state.invoices.values()].find((i) => i.userId === id)!;
    expect(byUser("stu-intra")).toMatchObject({ cgstPct: 9, sgstPct: 9, igstPct: 0, taxAmount: 1_525, totalAmount: 10_000 });
    expect(byUser("stu-inter")).toMatchObject({ cgstPct: 0, sgstPct: 0, igstPct: 18, taxAmount: 1_525, totalAmount: 10_000 });

    const intraText = await extractPdfText(state.storage.get(byUser("stu-intra").pdfStoragePath!)!);
    expect(intraText).toContain("CGST (9%)");
    expect(intraText).toContain("SGST (9%)");
    expect(intraText).not.toContain("IGST");
    const interText = await extractPdfText(state.storage.get(byUser("stu-inter").pdfStoragePath!)!);
    expect(interText).toContain("IGST (18%)");
    expect(interText).not.toMatch(/CGST|SGST/);
  });

  it("never issues a second invoice, number, PDF or email for the same payment", async () => {
    setValidInvoiceEnv({ INVOICE_PRICES_TAX_INCLUSIVE: "false" });
    stuState("stu-dup", "Maharashtra");
    const pay = await topUp("stu-dup", 10_000, "dup_a");

    // (The concurrent P2002 race is covered by the dedicated race test above.)
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await ensureInvoiceForPayment(pay.id, { now: NOW }));
    expect(results.every((r) => r.status === "ready")).toBe(true);
    expect(results.map((r) => (r.status === "ready" ? r.pdfGenerated : null))).toEqual([true, false, false]);
    expect(state.invoices.size).toBe(1);
    expect(state.sequences.get("2026-27")?.lastNumber).toBe(1);
    expect(state.emailCalls).toHaveLength(1);
    expect([...state.invoices.values()][0]!.totalAmount).toBe(10_000);
  });

  it("treats a kind as non-taxable only when INVOICE_NON_TAXABLE_KINDS says so", async () => {
    setValidInvoiceEnv({ INVOICE_NON_TAXABLE_KINDS: "WALLET_TOPUP" });
    stuState("stu-nt", "Maharashtra");
    const pay = await topUp("stu-nt", 10_000, "nt_a");
    await ensureInvoiceForPayment(pay.id, { now: NOW });
    const inv = [...state.invoices.values()][0]!;
    expect(inv).toMatchObject({ gstRatePct: 0, taxAmount: 0, grossAmount: 10_000, totalAmount: 10_000, igstPct: 0, cgstPct: 0 });
    const text = await extractPdfText(state.storage.get(inv.pdfStoragePath!)!);
    expect(text).not.toMatch(/IGST|CGST|SGST/);
    expect(text).toContain("\u20B9100.00");
  });

  it("renders a historical invoice from its stored amounts, not a recalculation", async () => {
    // Created under the old rule: Rs 129.00 was collected, GST was ADDED on top -> total 152.22.
    stuState("stu-old", "Maharashtra");
    const pay = await topUp("stu-old", 12_900, "old_a");
    const legacy = await mockDb.invoice.create({
      data: {
        invoiceNumber: "LM/2026-27/000007",
        orderId: "coins_old_a",
        paymentId: pay.id,
        userId: "stu-old",
        payerName: "Aarav Sharma",
        payerEmail: "stu-old@example.test",
        payerRole: "STUDENT",
        payerState: "Maharashtra",
        placeOfSupply: "Maharashtra",
        placeOfSupplySource: "USER_PROFILE",
        sacCode: "999293",
        gstRatePct: 18,
        lineItems: [{ description: "Wallet Coin Top-up (129 Coins)", sacCode: "999293", quantity: 1, unitPricePaise: 12_900, taxablePaise: 12_900, taxPaise: 2_322, totalPaise: 15_222 }],
        grossAmount: 12_900,
        cgstPct: 0,
        sgstPct: 0,
        igstPct: 18,
        taxAmount: 2_322,
        totalAmount: 15_222,
        status: "DRAFT",
        emailStatus: "SKIPPED",
        createdAt: new Date("2026-12-01T05:30:00Z"),
      },
    });

    const res = await retryInvoiceById(legacy.id);
    expect(res).toMatchObject({ status: "ready", invoiceNumber: "LM/2026-27/000007" });
    const after = state.invoices.get(legacy.id)!;
    expect([after.grossAmount, after.taxAmount, after.totalAmount]).toEqual([12_900, 2_322, 15_222]); // untouched
    expect(state.sequences.size).toBe(0); // no new invoice number consumed

    const text = await extractPdfText(state.storage.get(after.pdfStoragePath!)!);
    expect(text).toContain("Wallet Coin Top-up (129 Coins)"); // legacy description, no detail line
    expect(text).toContain("\u20B9129.00");
    expect(text).toContain("\u20B923.22");
    expect(text).toContain("\u20B9152.22");
    // Payment Received is what the gateway really collected; the mismatch is shown, not hidden.
    expect(text).toContain("Payment Received\n\u20B9129.00");
    expect(text).toContain("Balance Due\n\u20B923.22");

    // An already-issued PDF is never regenerated.
    const stored = state.storage.get(after.pdfStoragePath!)!;
    await retryInvoiceById(legacy.id);
    expect(state.storage.get(after.pdfStoragePath!)).toBe(stored);
  });

  it("lists new invoices with the combined description and unchanged amounts", async () => {
    stuState("stu-list", "Maharashtra");
    const pay = await topUp("stu-list", 10_000, "list_a");
    await ensureInvoiceForPayment(pay.id, { now: NOW });
    const [item] = await getUserInvoices("stu-list");
    expect(item).toMatchObject({ description: "Wallet Coin Top-up (100 Coins)", grossAmount: 8_475, taxAmount: 1_525, totalAmount: 10_000 });
  });
});
