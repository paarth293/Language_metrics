import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, db, logError } = vi.hoisted(() => {
  const tx = {
    user: { updateMany: vi.fn() },
    studentProfile: { update: vi.fn() },
    oAuthAccount: { deleteMany: vi.fn() },
    emailVerificationCode: { deleteMany: vi.fn() },
    deviceToken: { deleteMany: vi.fn() },
    notification: { deleteMany: vi.fn() },
    chatMessage: { deleteMany: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    studentProfile: { findMany: vi.fn() },
  };
  return { tx, db, logError: vi.fn() };
});

vi.mock("@repo/database", () => ({ db }));
vi.mock("@repo/logger", () => ({ log: { error: logError, warn: vi.fn(), info: vi.fn() } }));

import { DELETED_NAME, ERASURE_GRACE_DAYS, eraseDueAccounts, eraseStudentAccount, erasedEmail, erasureDueBefore } from "./account-erasure";

const USER = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-09T01:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
});

describe("erasureDueBefore", () => {
  it("is exactly the grace period before now", () => {
    expect(ERASURE_GRACE_DAYS).toBe(30);
    expect(erasureDueBefore(NOW).toISOString()).toBe("2026-11-09T01:00:00.000Z");
  });
});

describe("erasedEmail", () => {
  it("is unique per account, unroutable and carries nothing personal", () => {
    expect(erasedEmail(USER)).toBe(`deleted-${USER}@deleted.invalid`);
  });
});

describe("eraseStudentAccount", () => {
  it("claims the account only if it is still due and not yet erased", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });

    await eraseStudentAccount(USER, NOW);

    expect(tx.user.updateMany.mock.calls[0]![0].where).toEqual({
      id: USER,
      deletedAt: null,
      studentProfile: { deletionRequestedAt: { lte: erasureDueBefore(NOW) } },
    });
  });

  it("wipes every credential and identifier on the user", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });

    expect(await eraseStudentAccount(USER, NOW)).toBe(true);

    expect(tx.user.updateMany.mock.calls[0]![0].data).toEqual({
      email: erasedEmail(USER),
      deletedAt: NOW,
      passwordHash: null,
      username: null,
      emailVerified: false,
      emailVerificationToken: null,
      emailVerificationTokenPrefix: null,
      emailVerificationExpiry: null,
      passwordResetToken: null,
      passwordResetExpiry: null,
      totpEnabled: false,
      totpSecret: null,
      backupCodes: [],
    });
  });

  it("anonymises the profile and deletes personal rows", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });

    await eraseStudentAccount(USER, NOW);

    expect(tx.studentProfile.update).toHaveBeenCalledWith({
      where: { userId: USER },
      data: { name: DELETED_NAME, avatarUrl: null, dateOfBirth: null, billingState: null, status: "BLOCKED" },
    });
    for (const table of [tx.oAuthAccount, tx.emailVerificationCode, tx.deviceToken, tx.notification]) {
      expect(table.deleteMany).toHaveBeenCalledWith({ where: { userId: USER } });
    }
    expect(tx.chatMessage.deleteMany).toHaveBeenCalledWith({ where: { senderId: USER } });
  });

  it("touches nothing else when the account is no longer due (already erased, or two runs at once)", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 0 });

    expect(await eraseStudentAccount(USER, NOW)).toBe(false);

    expect(tx.studentProfile.update).not.toHaveBeenCalled();
    expect(tx.chatMessage.deleteMany).not.toHaveBeenCalled();
  });

  it("does all of it in one transaction, so a failure leaves nothing half-erased", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.deviceToken.deleteMany.mockRejectedValueOnce(new Error("db blip"));

    await expect(eraseStudentAccount(USER, NOW)).rejects.toThrow("db blip");
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe("eraseDueAccounts", () => {
  it("looks only at requests older than the grace period on accounts not yet erased", async () => {
    db.studentProfile.findMany.mockResolvedValue([]);

    await eraseDueAccounts(NOW);

    expect(db.studentProfile.findMany.mock.calls[0]![0].where).toEqual({
      deletionRequestedAt: { lte: erasureDueBefore(NOW) },
      user: { deletedAt: null },
    });
  });

  it("erases each due account and counts a failure without stopping the rest", async () => {
    db.studentProfile.findMany.mockResolvedValueOnce([{ userId: "a" }, { userId: "b" }, { userId: "c" }]);
    tx.user.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ count: 1 });

    const run = await eraseDueAccounts(NOW);

    expect(run).toEqual({ erased: 2, failed: 1, budgetExhausted: false });
    expect(logError).toHaveBeenCalledWith("account erasure failed", expect.objectContaining({ userId: "b" }));
  });
});
