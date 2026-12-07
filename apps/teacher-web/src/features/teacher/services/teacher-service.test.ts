import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  payoutFindMany: vi.fn(),
  coinFindMany: vi.fn(),
  bookingFindMany: vi.fn(),
  bookingAggregate: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
    payout: { findMany: mocks.payoutFindMany },
    coinTransaction: { findMany: mocks.coinFindMany },
    booking: { findMany: mocks.bookingFindMany, aggregate: mocks.bookingAggregate },
  },
}));
vi.mock("@repo/live-classes", () => ({ currentOrNextSession: vi.fn(), getJoinWindow: vi.fn() }));

import { TeacherService } from "./teacher-service";

const TEACHER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => vi.clearAllMocks());

describe("TeacherService.getEarnings", () => {
  const totals = {
    totalEarnings: 3_800_002_550,
    totalCommission: 552,
    totalStudentPayments: 4_000_003_100,
    totalClasses: 6,
    monthEarnings: 1800,
    monthClasses: 3,
    weekEarnings: 1200,
    weekClasses: 2,
    todayEarnings: 800,
    todayClasses: 1,
  };

  beforeEach(() => {
    mocks.queryRaw.mockResolvedValue([totals]);
    mocks.payoutFindMany.mockResolvedValue([
      {
        id: "p1",
        amount: 5000,
        status: "PAID",
        periodStart: new Date("2026-11-01"),
        periodEnd: new Date("2026-11-30"),
        transactionRef: "ref-1",
        createdAt: new Date("2026-12-01"),
        teacherId: TEACHER,
      },
    ]);
    mocks.coinFindMany.mockResolvedValue([
      { id: "c1", type: "EARNING", amount: 800, description: "Class", createdAt: new Date("2026-12-07"), userId: TEACHER },
    ]);
  });

  it("reads the booking totals in one statement rather than one aggregate per time window", async () => {
    await TeacherService.getEarnings(TEACHER);

    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(mocks.bookingAggregate).not.toHaveBeenCalled();
    expect(mocks.payoutFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.coinFindMany).toHaveBeenCalledTimes(1);
  });

  it("keeps the response shape the earnings page reads, with totals beyond 32 bits intact", async () => {
    const result = await TeacherService.getEarnings(TEACHER);

    expect(result.summary).toEqual({
      totalEarnings: 3_800_002_550,
      totalCommission: 552,
      totalStudentPayments: 4_000_003_100,
      totalClasses: 6,
      thisMonth: { earnings: 1800, classes: 3 },
      thisWeek: { earnings: 1200, classes: 2 },
      today: { earnings: 800, classes: 1 },
    });
    expect(result.payouts).toEqual([
      {
        id: "p1",
        amount: 5000,
        status: "PAID",
        periodStart: new Date("2026-11-01"),
        periodEnd: new Date("2026-11-30"),
        transactionRef: "ref-1",
        createdAt: new Date("2026-12-01"),
      },
    ]);
    expect(result.transactions).toEqual([
      { id: "c1", type: "EARNING", amount: 800, description: "Class", createdAt: new Date("2026-12-07") },
    ]);
  });

  it("scopes the payout and ledger reads to the teacher and bounds them", async () => {
    await TeacherService.getEarnings(TEACHER);

    expect(mocks.payoutFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teacherId: TEACHER }, take: 12 })
    );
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
