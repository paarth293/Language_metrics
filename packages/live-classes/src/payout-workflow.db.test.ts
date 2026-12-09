/**
 * The manual payout workflow against a REAL Postgres: the numbered scenarios
 * from the payouts spec, plus the races a mock cannot show.
 *
 * Same gate as teacher-earnings.db.test.ts: needs LEDGER_TEST_DATABASE_URL, and
 * only ever runs against a local database named ledger_* that DATABASE_URL also
 * points at.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.LEDGER_TEST_DATABASE_URL;

// Storage and email are the outside world: replaced with in-memory fakes.
const store = vi.hoisted(() => new Map<string, Buffer>());
const mail = vi.hoisted(() => ({ fail: false, sent: [] as Array<{ to: string; subject: string; attachments?: unknown[] }> }));

vi.mock("./invoice-storage", () => ({
  uploadPrivateInvoicePdf: async (key: string, bytes: Buffer) => (store.set(key, bytes), key),
  downloadPrivateInvoicePdf: async (key: string) => {
    const b = store.get(key);
    if (!b) throw new Error("missing");
    return b;
  },
}));
vi.mock("@repo/auth/plain-email", () => ({
  sendPlainEmail: async (i: { to: string; subject: string; attachments?: unknown[] }) => {
    if (mail.fail) return { ok: false, error: "smtp down" };
    mail.sent.push(i);
    return { ok: true, provider: "zoho" };
  },
}));

function assertSafeScratchDatabase() {
  const target = new URL(url!);
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname);
  if (!local || !target.pathname.replace(/^\//, "").startsWith("ledger_") || process.env.DATABASE_URL !== url) {
    throw new Error("Refusing to run: only against a local database named ledger_* that DATABASE_URL also points at.");
  }
}

describe.skipIf(!url)("manual payout workflow on a real database", () => {
  let db: typeof import("@repo/database").db;
  let wf: typeof import("./payout-workflow");
  let pd: typeof import("./payment-details");
  let earnings: typeof import("./teacher-earnings");
  let emails: typeof import("./financial-email");

  const admin = randomUUID();
  const other = randomUUID();
  const key = () => `test-${randomUUID()}`;

  /** A teacher with `available` rupees earned (settled earlier, so available now). */
  async function seedTeacher(opts: { available: number; approved?: boolean; details?: "VERIFIED" | "PENDING" | "NONE"; method?: "BANK_TRANSFER" | "UPI" }) {
    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@payout.test`, role: "TEACHER" } });
    await db.teacherProfile.create({
      data: { userId: id, name: "Asha Verma", experienceLevel: "EXPERIENCED", status: opts.approved === false ? "PENDING" : "APPROVED" },
    });
    if (opts.available > 0) {
      const commission = Math.round((opts.available / 70) * 30);
      await db.teacherLedgerEntry.create({
        data: {
          teacherId: id, kind: "CLASS_EARNING", grossAmount: opts.available + commission, commissionPct: 30, commissionAmount: commission,
          teacherAmount: opts.available, availableAt: new Date(Date.now() - 3_600_000), idempotencyKey: `earning:${randomUUID()}`, source: "SETTLEMENT",
        },
      });
    }
    const mode = opts.details ?? "VERIFIED";
    if (mode !== "NONE") {
      const data =
        opts.method === "UPI"
          ? { preferredMethod: "UPI" as const, upiId: "asha.verma@okhdfc" }
          : { preferredMethod: "BANK_TRANSFER" as const, bank: { accountHolderName: "Asha Verma", bankName: "HDFC Bank", accountNumber: "50100123456789", ifsc: "HDFC0001234" } };
      const { view } = await pd.submitPaymentDetails(id, data);
      if (mode === "VERIFIED") await pd.approvePaymentDetails({ teacherId: id, adminId: admin, expectedVersion: view.version! });
    }
    return id;
  }

  const balance = async (t: string) => (await earnings.getEarningsBalances(t)).available;

  beforeAll(async () => {
    assertSafeScratchDatabase();
    process.env.PAYMENT_DETAILS_ENCRYPTION_KEY = "a1".repeat(32);
    ({ db } = await import("@repo/database"));
    wf = await import("./payout-workflow");
    pd = await import("./payment-details");
    earnings = await import("./teacher-earnings");
    emails = await import("./financial-email");
    await db.$executeRawUnsafe(
      `TRUNCATE "User", "TeacherLedgerEntry", "Payout", "FinancialEmail", "PayoutEvent", "TeacherPaymentDetails", "TeacherPaymentDetailsEvent" RESTART IDENTITY CASCADE`
    );
  });

  beforeEach(() => {
    mail.fail = false;
    mail.sent.length = 0;
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("scenario 1+2: a class earning is available; paying part of it leaves the rest", async () => {
    const t = await seedTeacher({ available: 700 }); // a Rs 1,000 class: 70% is 700
    expect(await balance(t)).toBe(700);
    const res = await wf.initiatePayout({ teacherId: t, amount: 400, idempotencyKey: key(), adminId: admin });
    expect(res.payout).toMatchObject({ status: "PENDING", amount: 400, paymentMethod: "BANK_TRANSFER", currency: "INR", initiatedById: admin });
    expect(res.payout.payoutReference).toMatch(/^LMP-\d{4}-\d{6}$/);
    expect(res.payout.destinationMasked).toBe("HDFC Bank XXXXXXXX6789");
    expect(res.availableAfter).toBe(300);
    expect(await balance(t)).toBe(300); // reserved at once

    const paid = await wf.confirmPayoutPaid({ payoutId: res.payout.id, adminId: admin, utr: "hdfcr5 2026 120900123" });
    expect(paid.payout).toMatchObject({ status: "PAID", transactionRef: "HDFCR52026120900123", confirmedById: admin });
    expect(paid.payout.paidAt).toBeInstanceOf(Date);
    expect(paid.payout.receiptNumber).toMatch(/^LMR\/\d{4}-\d{2}\/\d{6}$/);
    expect(await balance(t)).toBe(300);
    expect(await wf.getTeacherPayoutTotals(t)).toEqual({ received: 400, inFlight: 0 });
  });

  it("scenario 3: paying more than is available is refused and changes nothing", async () => {
    const t = await seedTeacher({ available: 300 });
    await expect(wf.initiatePayout({ teacherId: t, amount: 500, idempotencyKey: key(), adminId: admin })).rejects.toMatchObject({ code: "INSUFFICIENT_AVAILABLE" });
    expect(await db.payout.count({ where: { teacherId: t } })).toBe(0);
    expect(await balance(t)).toBe(300);
  });

  it("scenario 4: unverified, rejected, missing details and unapproved teachers cannot be paid", async () => {
    const pending = await seedTeacher({ available: 500, details: "PENDING" });
    const none = await seedTeacher({ available: 500, details: "NONE" });
    const unapproved = await seedTeacher({ available: 500, approved: false });
    for (const t of [pending, none]) {
      await expect(wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin })).rejects.toMatchObject({ code: "PAYMENT_DETAILS_NOT_VERIFIED" });
    }
    await expect(wf.initiatePayout({ teacherId: unapproved, amount: 100, idempotencyKey: key(), adminId: admin })).rejects.toMatchObject({ code: "TEACHER_NOT_APPROVED" });

    const rejected = await seedTeacher({ available: 500, details: "PENDING" });
    const v = await pd.getPaymentDetailsView(rejected);
    await pd.rejectPaymentDetails({ teacherId: rejected, adminId: admin, expectedVersion: v.version!, reason: "Name does not match the account" });
    await expect(wf.initiatePayout({ teacherId: rejected, amount: 100, idempotencyKey: key(), adminId: admin })).rejects.toMatchObject({ code: "PAYMENT_DETAILS_NOT_VERIFIED" });
    expect(await db.payout.count({ where: { teacherId: { in: [pending, none, unapproved, rejected] } } })).toBe(0);
  });

  it("scenario 5: a failed payout restores the balance, once; a retry is a new payout", async () => {
    const t = await seedTeacher({ available: 600 });
    const { payout } = await wf.initiatePayout({ teacherId: t, amount: 600, idempotencyKey: key(), adminId: admin });
    expect(await balance(t)).toBe(0);

    const failed = await wf.failPayout({ payoutId: payout.id, adminId: admin, reason: "Beneficiary account closed" });
    expect(failed.payout).toMatchObject({ status: "FAILED", failureReason: "Beneficiary account closed" });
    expect(await balance(t)).toBe(600);
    // Repeats (double click, retry) credit nothing more.
    const again = await wf.failPayout({ payoutId: payout.id, adminId: admin, reason: "Beneficiary account closed" });
    expect(again.replayed).toBe(true);
    expect(await balance(t)).toBe(600);
    // Final: it cannot be paid afterwards.
    await expect(wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "UTR000001" })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });

    const retry = await wf.initiatePayout({ teacherId: t, amount: 600, idempotencyKey: key(), adminId: admin });
    expect(retry.payout.id).not.toBe(payout.id);
    expect(retry.payout.payoutReference).not.toBe(payout.payoutReference);
    expect(await balance(t)).toBe(0);
  });

  it("cancel releases the reservation once; a paid payout cannot be cancelled; a bank return (PAID to FAILED) restores it", async () => {
    const t = await seedTeacher({ available: 500 });
    const a = await wf.initiatePayout({ teacherId: t, amount: 200, idempotencyKey: key(), adminId: admin });
    await wf.cancelPayout({ payoutId: a.payout.id, adminId: admin, reason: "Created by mistake" });
    await wf.cancelPayout({ payoutId: a.payout.id, adminId: admin, reason: "Created by mistake" });
    expect(await balance(t)).toBe(500);

    const b = await wf.initiatePayout({ teacherId: t, amount: 300, idempotencyKey: key(), adminId: admin });
    await wf.markPayoutProcessing({ payoutId: b.payout.id, adminId: admin });
    await wf.confirmPayoutPaid({ payoutId: b.payout.id, adminId: admin, utr: "UTR000777" });
    await expect(wf.cancelPayout({ payoutId: b.payout.id, adminId: admin, reason: "Too late to cancel" })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(await balance(t)).toBe(200);
    await wf.failPayout({ payoutId: b.payout.id, adminId: admin, reason: "Bank returned the transfer" });
    expect(await balance(t)).toBe(500);
    expect(await wf.getTeacherPayoutTotals(t)).toEqual({ received: 0, inFlight: 0 });
  });

  it("scenario 6: a double submit and truly concurrent submits create one payout", async () => {
    const t = await seedTeacher({ available: 1000 });
    const k = key();
    const results = await Promise.all([1, 2, 3, 4].map(() => wf.initiatePayout({ teacherId: t, amount: 400, idempotencyKey: k, adminId: admin })));
    expect(new Set(results.map((r) => r.payout.id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await db.payout.count({ where: { teacherId: t } })).toBe(1);
    expect(await balance(t)).toBe(600);
    // The same key for a different amount is a client bug, not a replay.
    await expect(wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: k, adminId: admin })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("two admins paying the same teacher at once: only what is available gets paid", async () => {
    const t = await seedTeacher({ available: 500 });
    const results = await Promise.allSettled([
      wf.initiatePayout({ teacherId: t, amount: 300, idempotencyKey: key(), adminId: admin }),
      wf.initiatePayout({ teacherId: t, amount: 300, idempotencyKey: key(), adminId: other }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await balance(t)).toBe(200);
  });

  it("confirming twice with the same UTR is a replay; a different UTR on a paid payout is refused; a UTR can be used once", async () => {
    const t = await seedTeacher({ available: 900 });
    const a = await wf.initiatePayout({ teacherId: t, amount: 300, idempotencyKey: key(), adminId: admin });
    const b = await wf.initiatePayout({ teacherId: t, amount: 300, idempotencyKey: key(), adminId: admin });
    const first = await wf.confirmPayoutPaid({ payoutId: a.payout.id, adminId: admin, utr: "UTR-DUP-0001" });
    const second = await wf.confirmPayoutPaid({ payoutId: a.payout.id, adminId: admin, utr: "utr-dup-0001" });
    expect(second.replayed).toBe(true);
    expect(second.payout.receiptNumber).toBe(first.payout.receiptNumber);
    await expect(wf.confirmPayoutPaid({ payoutId: a.payout.id, adminId: admin, utr: "UTR-OTHER-02" })).rejects.toMatchObject({ code: "ALREADY_PAID_WITH_DIFFERENT_UTR" });
    await expect(wf.confirmPayoutPaid({ payoutId: b.payout.id, adminId: admin, utr: "UTR-DUP-0001" })).rejects.toMatchObject({ code: "DUPLICATE_UTR" });
    expect((await db.payout.findUniqueOrThrow({ where: { id: b.payout.id } })).status).toBe("PENDING");

    // Two admins racing the same UTR onto two payouts: exactly one wins.
    const c = await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin });
    const d = await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin });
    const race = await Promise.allSettled([
      wf.confirmPayoutPaid({ payoutId: c.payout.id, adminId: admin, utr: "UTR-RACE-0001" }),
      wf.confirmPayoutPaid({ payoutId: d.payout.id, adminId: other, utr: "UTR-RACE-0001" }),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("refuses a payment date in the future and a missing UTR", async () => {
    const t = await seedTeacher({ available: 300 });
    const { payout } = await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin });
    await expect(wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "UTR000009", paidAt: new Date(Date.now() + 86_400_000) })).rejects.toMatchObject({ code: "INVALID_PAID_DATE" });
    await expect(wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "" })).rejects.toMatchObject({ code: "INVALID_UTR" });
    expect((await db.payout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe("PENDING");
  });

  it("scenario 7: editing details forces re-verification, blocks new payouts, and leaves earlier payouts untouched", async () => {
    const t = await seedTeacher({ available: 1000 });
    const { payout } = await wf.initiatePayout({ teacherId: t, amount: 300, idempotencyKey: key(), adminId: admin });
    await wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "UTR-HIST-001" });

    await pd.submitPaymentDetails(t, { preferredMethod: "UPI", upiId: "new.id@okaxis" });
    const view = await pd.getPaymentDetailsView(t);
    expect(view.status).toBe("PENDING_VERIFICATION");
    await expect(wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin })).rejects.toMatchObject({ code: "PAYMENT_DETAILS_NOT_VERIFIED" });

    const history = await db.payout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(history).toMatchObject({ status: "PAID", paymentMethod: "BANK_TRANSFER", destinationMasked: "HDFC Bank XXXXXXXX6789", detailsVersion: 1 });

    await pd.approvePaymentDetails({ teacherId: t, adminId: admin, expectedVersion: view.version! });
    const next = await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin });
    expect(next.payout).toMatchObject({ paymentMethod: "UPI", detailsVersion: 2 });
    expect(next.payout.destinationMasked).toMatch(/^as\*+@okaxis$|^ne\*+@okaxis$/);
  });

  it("scenario 8: payouts of one teacher are not another's", async () => {
    const a = await seedTeacher({ available: 500 });
    const b = await seedTeacher({ available: 500 });
    const { payout } = await wf.initiatePayout({ teacherId: a, amount: 200, idempotencyKey: key(), adminId: admin });
    await wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "UTR-ISO-0001" });
    const receipts = await import("./payout-receipt");
    await expect(receipts.loadPayoutReceiptForTeacher(b, payout.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const mine = await receipts.loadPayoutReceiptForTeacher(a, payout.id);
    expect(mine.content.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(mine.filename).toMatch(/^payout-receipt-LMR-.*\.pdf$/);
    expect(await wf.getTeacherPayoutTotals(b)).toEqual({ received: 0, inFlight: 0 });
  });

  it("scenario 9: if the email fails the payout stays PAID, the email is queued, and a retry sends it with the receipt", async () => {
    const t = await seedTeacher({ available: 500 });
    mail.fail = true;
    const { payout } = await wf.initiatePayout({ teacherId: t, amount: 250, idempotencyKey: key(), adminId: admin });
    const res = await wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "UTR-MAIL-0001" });
    expect(res.payout.status).toBe("PAID");
    expect(await balance(t)).toBe(250);

    const row = await db.financialEmail.findUniqueOrThrow({ where: { idempotencyKey: `payout-paid:${payout.id}` } });
    expect(row).toMatchObject({ kind: "PAYOUT_PAID", status: "FAILED", attempts: 1 });
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect((row.payload as { remainingBalance?: number }).remainingBalance).toBe(250);

    mail.fail = false;
    const drained = await emails.drainFinancialEmails({ now: new Date(Date.now() + 3_600_000), limit: 1000, loadReceipt: (await import("./payout-receipt")).loadPayoutReceipt });
    expect(drained.sent).toBeGreaterThanOrEqual(1);
    const sent = mail.sent.find((m) => m.subject === "Your Language Metrics Teacher Payment Has Been Processed");
    expect(sent?.to).toBe(`${t}@payout.test`);
    expect(sent?.attachments).toHaveLength(1);
    expect((await db.financialEmail.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("SENT");
    expect((await db.payout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe("PAID");
  });

  it("writes an audit trail and in-app notifications, and the trail cannot be edited", async () => {
    const t = await seedTeacher({ available: 300 });
    const { payout } = await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin, note: "March payout" });
    await wf.markPayoutProcessing({ payoutId: payout.id, adminId: admin });
    await wf.confirmPayoutPaid({ payoutId: payout.id, adminId: admin, utr: "UTR-AUDIT-01" });
    const events = await db.payoutEvent.findMany({ where: { payoutId: payout.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.action)).toEqual(["INITIATED", "PROCESSING", "CONFIRMED_PAID"]);
    expect(events.every((e) => e.actorId === admin)).toBe(true);
    expect(await db.notification.count({ where: { userId: t, type: "PAYMENT_UPDATE" } })).toBe(2);
    await expect(db.payoutEvent.update({ where: { id: events[0]!.id }, data: { note: "tampered" } })).rejects.toThrow(/append-only|not allowed|cannot/i);
  });

  it("the database refuses a PAID payout with no UTR even if code were to try", async () => {
    const t = await seedTeacher({ available: 300 });
    const { payout } = await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin });
    await expect(db.payout.update({ where: { id: payout.id }, data: { status: "PAID" } })).rejects.toThrow(/manual_paid_check|check constraint/i);
  });

  it("cards, history and the platform position all come from the same numbers", async () => {
    const reporting = await import("./payout-reporting");
    const t = await seedTeacher({ available: 700 });
    const a = await wf.initiatePayout({ teacherId: t, amount: 400, idempotencyKey: key(), adminId: admin });
    await wf.confirmPayoutPaid({ payoutId: a.payout.id, adminId: admin, utr: "UTR-CARDS-01" });
    await wf.initiatePayout({ teacherId: t, amount: 100, idempotencyKey: key(), adminId: admin });

    const cards = await reporting.getTeacherMoneyCards(t);
    expect(cards).toEqual({ lifetimeEarnings: 700, availableForPayout: 200, totalReceived: 400, pendingPayout: 100, totalCommission: 300, held: 0 });
    // The identity the screens rely on.
    expect(cards.availableForPayout + cards.pendingPayout + cards.totalReceived).toBe(cards.lifetimeEarnings);

    // The teacher's ledger history never calls reserved money "paid".
    const earningsReport = await import("./teacher-earnings-report");
    const hist = await earningsReport.getTeacherEarningsReport(t, { range: "all", view: "paid", tzOffsetMinutes: 0, limit: 20 });
    expect(hist.history.rows.map((r) => r.earningStatus).sort()).toEqual(["PAID_OUT", "PAYOUT_RESERVED"]);

    const rows = await reporting.getTeacherFinancialRows([t]);
    expect(rows.get(t)).toMatchObject({ lifetimeEarnings: 700, available: 200, received: 400, pendingPayout: 100, detailsStatus: "VERIFIED" });

    const history = await reporting.listTeacherPayouts(t);
    expect(history.map((h) => h.status)).toEqual(["PENDING", "PAID"]);
    expect(history[0]).toMatchObject({ utr: null, hasReceipt: false });
    expect(history[1]).toMatchObject({ utr: "UTR-CARDS-01", hasReceipt: true });

    const payable = (await reporting.listPayableTeachers()).find((p) => p.teacherId === t);
    expect(payable).toMatchObject({ available: 200, pendingPayout: 100, canPay: true, methodLabel: "Bank transfer", destinationMasked: "HDFC Bank XXXXXXXX6789" });

    const report = await reporting.getPayoutReport({ teacherId: t, status: "PAID" });
    expect(report.total).toBe(1);
    expect(report.summary.PAID).toEqual({ count: 1, amount: 400 });
    const byMethod = await reporting.getPayoutReport({ teacherId: t, method: "UPI" });
    expect(byMethod.total).toBe(0);

    const position = await reporting.getPlatformPayoutPosition();
    expect(position.reconciled).toBe(true);
    expect(position.difference).toBe(0);
    expect(position.ledgerPayouts).toBe(position.payoutRows);
  });
});
