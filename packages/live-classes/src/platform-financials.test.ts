import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@repo/database", () => ({ db: { $queryRaw: mocks.queryRaw } }));

import { getPlatformFinancials } from "./platform-financials";

/** One class of 1,000 coins: 300 commission, 700 teacher, 200 already paid out. */
const base = {
  studentPaymentsPaise: 500_000, refundedPaise: 10_000, failedCount: 2, failedPaise: 20_000,
  gross: 1000, commission: 300, teacherEarned: 700, pending: 0, available: 500, paidOut: 200,
  reversedGross: 0, overpaid: 0, teachers: 1,
  payoutPending: 0, payoutProcessing: 0, payoutPaid: 200, payoutFailed: 50,
  billingCharged: 1000, unreconciledClasses: 0, unreconciledCoins: 0,
};

beforeEach(() => mocks.queryRaw.mockReset());

describe("getPlatformFinancials", () => {
  it("keeps cash (paise) and class money (coins) in separate sections", async () => {
    mocks.queryRaw.mockResolvedValueOnce([base]);
    const f = await getPlatformFinancials();
    expect(f.cash).toEqual({ studentPaymentsPaise: 500_000, refundedPaise: 10_000, failedCount: 2, failedPaise: 20_000 });
    expect(f.classMoney).toMatchObject({ gross: 1000, commission: 300, teacherEarned: 700, available: 500, paidOut: 200, teachersWithEarnings: 1 });
    expect(f.payouts).toEqual({ pending: 0, processing: 0, paid: 200, failed: 50 });
  });

  it("a consistent ledger has every check at zero", async () => {
    mocks.queryRaw.mockResolvedValueOnce([base]);
    const { checks } = await getPlatformFinancials();
    expect(checks).toEqual({ splitDrift: 0, classChargeVsLedger: 0, payoutsVsLedger: 0, unreconciledClasses: 0, unreconciledCoins: 0 });
  });

  it("commission and teacher earnings always add back to the gross", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ ...base, gross: 1500, commission: 450, teacherEarned: 1050 }]);
    expect((await getPlatformFinancials()).checks.splitDrift).toBe(0);
    mocks.queryRaw.mockResolvedValueOnce([{ ...base, commission: 299 }]);
    expect((await getPlatformFinancials()).checks.splitDrift).toBe(1);
  });

  it("a refunded class is not a discrepancy: billing keeps the charge, the ledger nets the reversal", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ ...base, gross: 500, commission: 150, teacherEarned: 350, reversedGross: 500, billingCharged: 1000, available: 150, paidOut: 200 }]);
    expect((await getPlatformFinancials()).checks.classChargeVsLedger).toBe(0);
  });

  it("surfaces a settled, charged class that never reached the ledger", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ ...base, gross: 0, commission: 0, teacherEarned: 0, available: 0, paidOut: 0, payoutPaid: 0, billingCharged: 1000, unreconciledClasses: 1, unreconciledCoins: 1000 }]);
    const { checks } = await getPlatformFinancials();
    expect(checks.unreconciledClasses).toBe(1);
    expect(checks.unreconciledCoins).toBe(1000);
    // Only classes that have a ledger row are compared, so this is not double-counted.
    expect(checks.classChargeVsLedger).toBe(0);
  });

  it("surfaces payouts recorded in the Payout table but missing from the ledger", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ ...base, payoutPaid: 700 }]);
    expect((await getPlatformFinancials()).checks.payoutsVsLedger).toBe(500);
  });

  it("failed payouts are listed but are not money that left", async () => {
    mocks.queryRaw.mockResolvedValueOnce([base]);
    const f = await getPlatformFinancials();
    expect(f.payouts.failed).toBe(50);
    expect(f.checks.payoutsVsLedger).toBe(0);
  });

  it("is one statement", async () => {
    mocks.queryRaw.mockResolvedValueOnce([base]);
    await getPlatformFinancials();
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
  });
});
