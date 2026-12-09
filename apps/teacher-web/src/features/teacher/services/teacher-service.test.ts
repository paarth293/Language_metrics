import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  moneyCards: vi.fn(),
  listPayouts: vi.fn(),
  coinFindMany: vi.fn(),
  bookingFindMany: vi.fn(),
  bookingAggregate: vi.fn(),
  summary: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
    coinTransaction: { findMany: mocks.coinFindMany },
    booking: { findMany: mocks.bookingFindMany, aggregate: mocks.bookingAggregate },
  },
}));
vi.mock("@repo/live-classes", () => ({
  currentOrNextSession: vi.fn(),
  getJoinWindow: vi.fn(),
  getEarningsSummary: mocks.summary,
  getTeacherMoneyCards: mocks.moneyCards,
  listTeacherPayouts: mocks.listPayouts,
}));

import { TeacherService } from "./teacher-service";

const TEACHER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => vi.clearAllMocks());

describe("TeacherService.getEarnings", () => {
  const summary = {
    balances: {
      totalEarned: 3_800_002_550,
      pending: 700,
      paidOut: 1000,
      available: 3_800_000_850,
      overpaid: 0,
      gross: 4_000_003_100,
      commission: 200_000_552,
      upcoming: { classes: 2, gross: 1500, commission: 450, teacher: 1050 },
    },
    rollups: {
      today: { earned: 800, classes: 1 },
      week: { earned: 1200, classes: 2 },
      month: { earned: 1800, classes: 3 },
      lifetime: { earned: 3_800_002_550, classes: 6 },
    },
  };

  beforeEach(() => {
    mocks.summary.mockResolvedValue(summary);
    mocks.moneyCards.mockResolvedValue({ lifetimeEarnings: 3_800_002_550, availableForPayout: 3_800_000_850, totalReceived: 5000, pendingPayout: 250, totalCommission: 200_000_552, held: 700 });
    mocks.listPayouts.mockResolvedValue([
      {
        id: "p1",
        payoutReference: "LMP-2026-000001",
        amount: 5000,
        status: "PAID",
        methodLabel: "Bank transfer",
        destinationMasked: "HDFC Bank XXXXXXXX6789",
        utr: "UTR123456",
        paidAt: new Date("2026-12-01"),
        createdAt: new Date("2026-11-30"),
        receiptNumber: "LMR/2026-27/000001",
        hasReceipt: true,
        failureReason: null,
      },
      {
        id: "p2",
        payoutReference: "LMP-2026-000002",
        amount: 100,
        status: "FAILED",
        methodLabel: "UPI",
        destinationMasked: "as****@okhdfc",
        utr: null,
        paidAt: null,
        createdAt: new Date("2026-12-02"),
        receiptNumber: null,
        hasReceipt: false,
        failureReason: "Beneficiary account closed",
      },
    ]);
    mocks.coinFindMany.mockResolvedValue([
      { id: "c1", type: "EARNING", amount: 800, description: "Class", createdAt: new Date("2026-12-07"), userId: TEACHER },
    ]);
  });

  it("reads every figure from the ledger summary, not from booking rows", async () => {
    await TeacherService.getEarnings(TEACHER, 330);

    expect(mocks.summary).toHaveBeenCalledTimes(1);
    expect(mocks.summary).toHaveBeenCalledWith(TEACHER, 330);
    expect(mocks.queryRaw).not.toHaveBeenCalled();
    expect(mocks.bookingAggregate).not.toHaveBeenCalled();
    expect(mocks.moneyCards).toHaveBeenCalledWith(TEACHER);
    expect(mocks.listPayouts).toHaveBeenCalledTimes(1);
    expect(mocks.coinFindMany).toHaveBeenCalledTimes(1);
  });

  it("keeps the response shape the earnings page reads, with totals beyond 32 bits intact", async () => {
    const result = await TeacherService.getEarnings(TEACHER);

    expect(result.summary).toEqual({
      totalEarnings: 3_800_002_550,
      totalCommission: 200_000_552,
      totalStudentPayments: 4_000_003_100,
      totalClasses: 6,
      thisMonth: { earnings: 1800, classes: 3 },
      thisWeek: { earnings: 1200, classes: 2 },
      today: { earnings: 800, classes: 1 },
    });
    expect(result.payoutTotals).toEqual({ received: 5000, pending: 250 });
    expect(result.payouts).toEqual([
      {
        id: "p1",
        reference: "LMP-2026-000001",
        amount: 5000,
        status: "PAID",
        method: "Bank transfer",
        destination: "HDFC Bank XXXXXXXX6789",
        utr: "UTR123456",
        paidAt: new Date("2026-12-01"),
        receiptAvailable: true,
        failureReason: null,
        createdAt: new Date("2026-11-30"),
      },
      {
        id: "p2",
        reference: "LMP-2026-000002",
        amount: 100,
        status: "FAILED",
        method: "UPI",
        destination: "as****@okhdfc",
        utr: null,
        paidAt: null,
        receiptAvailable: false,
        failureReason: "Beneficiary account closed",
        createdAt: new Date("2026-12-02"),
      },
    ]);
    expect(result.transactions).toEqual([
      { id: "c1", type: "EARNING", amount: 800, description: "Class", createdAt: new Date("2026-12-07") },
    ]);
  });

  it("adds the balances a teacher needs: available, pending, paid out and upcoming (kept apart from earned)", async () => {
    const { balances } = await TeacherService.getEarnings(TEACHER);

    expect(balances).toMatchObject({ pending: 700, paidOut: 1000, available: 3_800_000_850 });
    expect(balances.upcoming).toEqual({ classes: 2, gross: 1500, commission: 450, teacher: 1050 });
    // Upcoming money is not part of the earned total.
    expect(balances.totalEarned).toBe(3_800_002_550);
  });

  it("scopes the payout and ledger reads to the teacher and bounds them", async () => {
    await TeacherService.getEarnings(TEACHER);

    expect(mocks.listPayouts).toHaveBeenCalledWith(TEACHER, 12);
    expect(mocks.coinFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: TEACHER }, take: 20 })
    );
  });
});

describe("TeacherService.getStudents", () => {
  const future = new Date(Date.now() + 3 * 24 * 3600_000);
  const past = new Date(Date.now() - 3 * 24 * 3600_000);

  it("asks only for the columns it uses, not whole student, session and review rows", async () => {
    mocks.bookingFindMany.mockResolvedValue([]);

    await TeacherService.getStudents(TEACHER);

    const args = mocks.bookingFindMany.mock.calls[0][0];
    expect(args.include).toBeUndefined();
    expect(args.select).toEqual({
      studentId: true,
      teacherEarnings: true,
      student: { select: { userId: true, name: true, avatarUrl: true, proficiencyLevel: true } },
      sessions: { select: { status: true, scheduledStart: true } },
      review: { select: { rating: true, comment: true } },
    });
    expect(args.orderBy).toEqual({ updatedAt: "desc" });
  });

  it("groups a student's bookings into one row with the totals the page shows", async () => {
    const student = { userId: "s1", name: "Asha", avatarUrl: null, proficiencyLevel: "B1" };
    mocks.bookingFindMany.mockResolvedValue([
      {
        studentId: "s1",
        teacherEarnings: 800,
        student,
        sessions: [
          { status: "COMPLETED", scheduledStart: past },
          { status: "SCHEDULED", scheduledStart: future },
          { status: "CANCELLED", scheduledStart: future },
        ],
        review: { rating: 5, comment: "Great" },
      },
      {
        studentId: "s1",
        teacherEarnings: 400,
        student,
        sessions: [{ status: "COMPLETED", scheduledStart: new Date(past.getTime() - 86_400_000) }],
        review: null,
      },
    ]);

    const [row, ...rest] = await TeacherService.getStudents(TEACHER);

    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({
      id: "s1",
      name: "Asha",
      level: "B1",
      totalClasses: 4,
      completedClasses: 2,
      upcomingClasses: 1,
      totalSpent: 1200,
      rating: 5,
      reviewComment: "Great",
    });
    expect(row.lastClassDate).toEqual(past);
    expect(row.nextClassDate).toEqual(future);
  });
});
