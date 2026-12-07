import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];

const mocks = vi.hoisted(() => ({
  captureHold: vi.fn(),
  releaseHold: vi.fn(),
  queryRaw: vi.fn(),
  sessionFindUnique: vi.fn(),
  billingFindUnique: vi.fn(),
}));

vi.mock("@repo/database", () => {
  const tx = {
    $queryRaw: mocks.queryRaw,
    classSession: { findUnique: mocks.sessionFindUnique },
    sessionBilling: { findUnique: mocks.billingFindUnique },
  };
  return {
    db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) },
    captureHold: mocks.captureHold,
    releaseHold: mocks.releaseHold,
    hold: vi.fn(),
    refund: vi.fn(),
  };
});

import { refundSessionHold, settleClassSession } from "./settlement";

const SESSION_ID = "9c0c5f0e-2f4a-4c53-9b7a-0d6b1a2c3d4e";
const settledBilling = {
  status: "SETTLED",
  billedMinutes: 25,
  chargedCoins: 50,
  refundedCoins: 10,
  requiresReview: false,
  reason: "Settled",
};

beforeEach(() => {
  order.length = 0;
  vi.clearAllMocks();
  mocks.queryRaw.mockImplementation(async () => {
    order.push("lock");
    return [];
  });
  mocks.sessionFindUnique.mockImplementation(async () => {
    order.push("read-session");
    return {
      id: SESSION_ID,
      billableSeconds: 1500,
      connectionSeconds: 3000,
      noShow: "NONE",
      billing: settledBilling,
    };
  });
  mocks.billingFindUnique.mockImplementation(async () => {
    order.push("read-billing");
    return { ...settledBilling, studentId: "stu", heldCoins: 60 };
  });
});

describe("settleClassSession locking", () => {
  it("takes the session row lock before it reads the billing state", async () => {
    await settleClassSession(SESSION_ID);

    expect(order).toEqual(["lock", "read-session"]);
    expect(mocks.queryRaw.mock.calls[0]?.[0].join("?")).toContain('FOR UPDATE');
  });

  it("stands down when the lock waiter finds the class already settled, and moves no coins", async () => {
    const outcome = await settleClassSession(SESSION_ID);

    expect(outcome.alreadySettled).toBe(true);
    expect(mocks.captureHold).not.toHaveBeenCalled();
  });
});

describe("refundSessionHold locking", () => {
  it("locks the session before reading billing, and releases nothing when settlement got there first", async () => {
    await refundSessionHold(SESSION_ID, "cancelled", {
      $queryRaw: mocks.queryRaw,
      sessionBilling: { findUnique: mocks.billingFindUnique },
    } as never);

    expect(order).toEqual(["lock", "read-billing"]);
    expect(mocks.releaseHold).not.toHaveBeenCalled();
  });
});
