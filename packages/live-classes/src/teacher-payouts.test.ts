import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  queryRaw: vi.fn(),
  payoutCreate: vi.fn(),
  entryCreate: vi.fn(),
}));

vi.mock("@repo/database", () => {
  const tx = { $queryRaw: mocks.queryRaw, payout: { create: mocks.payoutCreate }, teacherLedgerEntry: { create: mocks.entryCreate } };
  return { db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import { createLedgerPayout, PayoutError } from "./teacher-earnings";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-03-11T08:00:00Z");

/** Statement 1 is the teacher-row lock, statement 2 the balance read. */
function setBalance(b: { totalEarned: number; pending: number; paidOut: number }, teacherExists = true) {
  mocks.queryRaw.mockReset();
  mocks.queryRaw
    .mockImplementationOnce(async () => (mocks.order.push("lock"), teacherExists ? [{ userId: TEACHER }] : []))
    .mockImplementationOnce(async () => (mocks.order.push("balance"), [{ ...b, gross: 0, commission: 0 }]));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.order.length = 0;
  mocks.payoutCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "payout-1", ...data }));
  mocks.entryCreate.mockResolvedValue({});
});

describe("createLedgerPayout", () => {
  it("pays out of the available balance, writing the payout and its ledger debit together", async () => {
    setBalance({ totalEarned: 1000, pending: 300, paidOut: 100 }); // available = 600
    const res = await createLedgerPayout({ teacherId: TEACHER, amount: 400, note: "March payout", now });

    expect(res).toEqual({ payoutId: "payout-1", availableAfter: 200 });
    expect(mocks.payoutCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ teacherId: TEACHER, amount: 400, status: "PAID", transactionRef: "March payout" }) });
    expect(mocks.entryCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ teacherId: TEACHER, kind: "PAYOUT", payoutId: "payout-1", teacherAmount: -400, idempotencyKey: "payout:payout-1" }),
    });
  });

  it("refuses to pay more than is available, and says how much is still held", async () => {
    setBalance({ totalEarned: 1000, pending: 300, paidOut: 100 });
    await expect(createLedgerPayout({ teacherId: TEACHER, amount: 601, note: "x", now })).rejects.toMatchObject({
      code: "INSUFFICIENT_AVAILABLE",
      message: expect.stringContaining("300 is still in its hold period"),
    });
    expect(mocks.payoutCreate).not.toHaveBeenCalled();
    expect(mocks.entryCreate).not.toHaveBeenCalled();
  });

  it("can pay exactly the available balance, never pending money", async () => {
    setBalance({ totalEarned: 1000, pending: 300, paidOut: 100 });
    await expect(createLedgerPayout({ teacherId: TEACHER, amount: 600, note: "x", now })).resolves.toMatchObject({ availableAfter: 0 });
    setBalance({ totalEarned: 700, pending: 700, paidOut: 0 }); // everything still held
    await expect(createLedgerPayout({ teacherId: TEACHER, amount: 1, note: "x", now })).rejects.toMatchObject({ code: "INSUFFICIENT_AVAILABLE" });
  });

  it("locks the teacher before reading the balance, so concurrent payouts queue", async () => {
    setBalance({ totalEarned: 1000, pending: 0, paidOut: 0 });
    await createLedgerPayout({ teacherId: TEACHER, amount: 100, note: "x", now });
    expect(mocks.order).toEqual(["lock", "balance"]);
  });

  it("rejects an unknown teacher", async () => {
    setBalance({ totalEarned: 0, pending: 0, paidOut: 0 }, false);
    await expect(createLedgerPayout({ teacherId: TEACHER, amount: 100, note: "x", now })).rejects.toMatchObject({ code: "TEACHER_NOT_FOUND" });
    expect(mocks.payoutCreate).not.toHaveBeenCalled();
  });

  it("rejects non-positive, fractional and unsafe amounts before touching the database", async () => {
    for (const amount of [0, -5, 10.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      await expect(createLedgerPayout({ teacherId: TEACHER, amount, note: "x", now })).rejects.toBeInstanceOf(PayoutError);
    }
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });
});
