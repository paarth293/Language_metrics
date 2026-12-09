import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitRevenue } from "@repo/api-contracts";

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@repo/database", () => ({ db: { $queryRaw: mocks.queryRaw } }));

import {
  earningStatusOf,
  getEarningsSummary,
  getTeacherEarningsReport,
  parseEarningsQuery,
  periodBounds,
  refundStatusOf,
  resolveEarningsRange,
  type EarningsQuery,
} from "./teacher-earnings-report";

const IST = 330; // minutes east of UTC

describe("periodBounds: the teacher's own day, week and month", () => {
  it("cuts today at local midnight, not UTC midnight", () => {
    // 2026-03-10 22:00 UTC is already 03:30 on the 11th in India.
    const b = periodBounds(new Date("2026-03-10T22:00:00Z"), IST);
    expect(b.todayStart.toISOString()).toBe("2026-03-10T18:30:00.000Z"); // 11 Mar 00:00 IST
    expect(periodBounds(new Date("2026-03-10T22:00:00Z"), 0).todayStart.toISOString()).toBe("2026-03-10T00:00:00.000Z");
  });

  it("starts the week on Monday, like the dashboard and schedule", () => {
    // Wednesday 11 March 2026.
    expect(periodBounds(new Date("2026-03-11T08:00:00Z"), 0).weekStart.toISOString()).toBe("2026-03-09T00:00:00.000Z");
    // Sunday 15 March belongs to the week that began Monday the 9th.
    expect(periodBounds(new Date("2026-03-15T08:00:00Z"), 0).weekStart.toISOString()).toBe("2026-03-09T00:00:00.000Z");
    // Monday itself.
    expect(periodBounds(new Date("2026-03-09T00:30:00Z"), 0).weekStart.toISOString()).toBe("2026-03-09T00:00:00.000Z");
  });

  it("finds the month and previous month across a year boundary", () => {
    const b = periodBounds(new Date("2026-01-05T12:00:00Z"), 0);
    expect(b.monthStart.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(b.prevMonthStart.toISOString()).toBe("2025-12-01T00:00:00.000Z");
  });

  it("a late-evening UTC instant that is already next month locally uses the local month", () => {
    const b = periodBounds(new Date("2026-03-31T20:00:00Z"), IST); // 1 April 01:30 IST
    expect(b.monthStart.toISOString()).toBe("2026-03-31T18:30:00.000Z");
  });
});

describe("resolveEarningsRange", () => {
  const now = new Date("2026-03-11T08:00:00Z");
  it("today, week, month and previous month are half-open [from, to)", () => {
    expect(resolveEarningsRange("today", now, 0)).toEqual({ from: new Date("2026-03-11T00:00:00Z"), to: new Date("2026-03-12T00:00:00Z") });
    expect(resolveEarningsRange("week", now, 0)).toEqual({ from: new Date("2026-03-09T00:00:00Z"), to: new Date("2026-03-16T00:00:00Z") });
    expect(resolveEarningsRange("month", now, 0)).toEqual({ from: new Date("2026-03-01T00:00:00Z"), to: new Date("2026-04-01T00:00:00Z") });
    expect(resolveEarningsRange("prev_month", now, 0)).toEqual({ from: new Date("2026-02-01T00:00:00Z"), to: new Date("2026-03-01T00:00:00Z") });
  });
  it("all is unbounded and custom passes its dates through", () => {
    expect(resolveEarningsRange("all", now, 0)).toEqual({ from: null, to: null });
    const from = new Date("2026-01-01T00:00:00Z");
    const to = new Date("2026-02-01T00:00:00Z");
    expect(resolveEarningsRange("custom", now, 0, { from, to })).toEqual({ from, to });
  });
});

describe("parseEarningsQuery", () => {
  const parse = (qs: string) => parseEarningsQuery(new URLSearchParams(qs));
  it("defaults to everything, newest first, one page", () => {
    expect(parse("")).toMatchObject({ ok: true, query: { range: "all", view: "all", tzOffsetMinutes: 0, limit: 20 } });
  });
  it("rejects unknown ranges and views, bad timezones and oversized pages", () => {
    expect(parse("range=forever")).toMatchObject({ ok: false });
    expect(parse("view=everything")).toMatchObject({ ok: false });
    expect(parse("tz=9999")).toMatchObject({ ok: false });
    expect(parse("tz=5.5")).toMatchObject({ ok: false });
    expect(parse("limit=101")).toMatchObject({ ok: false });
  });
  it("validates custom ranges", () => {
    expect(parse("range=custom")).toMatchObject({ ok: false });
    expect(parse("range=custom&from=2026-02-01&to=2026-01-01")).toMatchObject({ ok: false });
    expect(parse("range=custom&from=2020-01-01&to=2030-01-01")).toMatchObject({ ok: false });
    expect(parse("range=custom&from=2026-01-01&to=2026-02-01")).toMatchObject({ ok: true });
  });
  it("needs both halves of a cursor and a real uuid", () => {
    expect(parse("before=2026-01-01T00:00:00Z")).toMatchObject({ ok: false });
    expect(parse("before=2026-01-01T00:00:00Z&beforeId=not-a-uuid")).toMatchObject({ ok: false });
    expect(parse("before=2026-01-01T00:00:00Z&beforeId=11111111-1111-4111-8111-111111111111")).toMatchObject({ ok: true });
  });
});

describe("status labels", () => {
  const now = new Date("2026-03-10T00:00:00Z");
  const later = new Date("2026-03-11T00:00:00Z");
  const earlier = new Date("2026-03-09T00:00:00Z");
  it("an earning is pending until its hold passes, then available", () => {
    expect(earningStatusOf("CLASS_EARNING", 700, later, now)).toBe("PENDING");
    expect(earningStatusOf("CLASS_EARNING", 700, earlier, now)).toBe("AVAILABLE");
  });
  it("reversals, adjustments and payouts keep their own labels", () => {
    expect(earningStatusOf("REVERSAL", -700, later, now)).toBe("REVERSED");
    expect(earningStatusOf("ADJUSTMENT", 100, later, now)).toBe("ADJUSTED");
    expect(earningStatusOf("PAYOUT", -500, null, now)).toBe("PAID_OUT");
    expect(earningStatusOf("PAYOUT", 500, null, now)).toBe("PAYOUT_RETURNED");
  });
  it("a payout debit is only 'paid out' once an admin confirmed it", () => {
    expect(earningStatusOf("PAYOUT", -500, null, now, "PENDING")).toBe("PAYOUT_RESERVED");
    expect(earningStatusOf("PAYOUT", -500, null, now, "PROCESSING")).toBe("PAYOUT_RESERVED");
    expect(earningStatusOf("PAYOUT", -500, null, now, "PAID")).toBe("PAID_OUT");
    expect(earningStatusOf("PAYOUT", -500, null, now, "FAILED")).toBe("PAYOUT_VOID");
    expect(earningStatusOf("PAYOUT", -500, null, now, "CANCELLED")).toBe("PAYOUT_VOID");
  });
  it("refund status compares what was reversed with what the class charged", () => {
    expect(refundStatusOf(1000, null)).toBe("NONE");
    expect(refundStatusOf(1000, 0)).toBe("NONE");
    expect(refundStatusOf(1000, 400)).toBe("PARTIAL");
    expect(refundStatusOf(1000, 1000)).toBe("FULL");
  });
});

describe("getTeacherEarningsReport", () => {
  const TEACHER_A = "11111111-1111-4111-8111-111111111111";
  const now = new Date("2026-03-11T08:00:00Z");
  const query: EarningsQuery = { range: "month", view: "completed", tzOffsetMinutes: 0, limit: 20 };
  const filtered = { pGross: 1500, pCommission: 450, pEarned: 1050, pPaidOut: 0, pClasses: 2 };
  const summaryRow = {
    totalEarned: 1050, pending: 350, paidOut: 0, gross: 1500, commission: 450, lifetimeClasses: 2,
    todayEarned: 0, todayClasses: 0, weekEarned: 350, weekClasses: 1, monthEarned: 1050, monthClasses: 2,
    upClasses: 1, upGross: 500, upCommission: 150,
  };
  const historyRow = {
    id: "e1", kind: "CLASS_EARNING", bookingId: "b1", classSessionId: "s1", payoutId: null,
    grossAmount: 1000, commissionPct: 30, commissionAmount: 300, teacherAmount: 700,
    availableAt: new Date("2026-03-10T10:00:00Z"), createdAt: new Date("2026-03-09T10:00:00Z"), note: null,
    studentName: "Asha", scheduledStart: new Date("2026-03-09T09:00:00Z"), billingStatus: "SETTLED", reversedGross: 300,
  };
  // Statement order: filtered totals, summary, then history (or upcoming).
  const queue = (last: unknown[], f = filtered) => {
    mocks.queryRaw.mockReset();
    mocks.queryRaw.mockResolvedValueOnce([f]).mockResolvedValueOnce([summaryRow]).mockResolvedValueOnce(last);
  };

  beforeEach(() => queue([historyRow]));

  it("returns balances, rollups, filtered totals and a fully described history row", async () => {
    const r = await getTeacherEarningsReport(TEACHER_A, query, now);
    expect(r.balances).toMatchObject({ totalEarned: 1050, pending: 350, available: 700, upcoming: { classes: 1, gross: 500, commission: 150, teacher: 350 } });
    expect(r.rollups.month).toEqual({ earned: 1050, classes: 2 });
    expect(r.period).toMatchObject({ gross: 1500, commission: 450, earned: 1050, classes: 2, view: "completed" });
    expect(r.history.rows[0]).toMatchObject({
      studentName: "Asha", bookingId: "b1", transactionRef: "settle:s1",
      gross: 1000, commission: 300, teacher: 700, commissionPct: 30,
      paymentStatus: "SETTLED", earningStatus: "AVAILABLE", refundStatus: "PARTIAL",
    });
    expect(r.history.hasMore).toBe(false);
  });

  it("uses three statements, not one per card", async () => {
    await getTeacherEarningsReport(TEACHER_A, query, now);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(3);
  });

  it("every statement is bound to the teacher id it was given, and nothing else supplies one", async () => {
    await getTeacherEarningsReport(TEACHER_A, query, now);
    for (const call of mocks.queryRaw.mock.calls) {
      expect(call.slice(1)).toContain(TEACHER_A);
      expect((call[0] as string[]).join("?")).toContain('"teacherId" = ');
    }
  });

  it("reports the next cursor when a page is full", async () => {
    queue([historyRow, { ...historyRow, id: "e2", createdAt: new Date("2026-03-08T10:00:00Z") }]);
    const r = await getTeacherEarningsReport(TEACHER_A, { ...query, limit: 1 }, now);
    expect(r.history.rows).toHaveLength(1);
    expect(r.history.hasMore).toBe(true);
    expect(r.history.nextCursor).toEqual({ before: "2026-03-09T10:00:00.000Z", beforeId: "e1" });
  });

  it("the upcoming view lists paid-for classes with the same 30/70 split and keeps them out of earned totals", async () => {
    queue(
      [{ classSessionId: "s9", bookingId: "b9", studentName: "Ravi", scheduledStart: new Date("2026-03-20T10:00:00Z"), status: "SCHEDULED", heldCoins: 1000, commissionPct: 30 }],
      { pGross: 0, pCommission: 0, pEarned: 0, pPaidOut: 0, pClasses: 0 }
    );
    const r = await getTeacherEarningsReport(TEACHER_A, { ...query, view: "upcoming" }, now);
    expect(r.history.rows).toEqual([]);
    expect(r.upcomingClasses).toEqual([expect.objectContaining({ gross: 1000, commission: 300, teacher: 700 })]);
    expect(r.period).toMatchObject({ view: "upcoming", earned: 700, classes: 1 });
    expect(r.balances.totalEarned).toBe(1050);
    expect(r.rollups.lifetime.earned).toBe(1050);
  });
});

describe("getEarningsSummary", () => {
  const row = {
    totalEarned: 1050, pending: 350, paidOut: 200, gross: 1500, commission: 450, lifetimeClasses: 2,
    todayEarned: 0, todayClasses: 0, weekEarned: 0, weekClasses: 0, monthEarned: 0, monthClasses: 0,
    upClasses: 0, upGross: 0, upCommission: 0,
  };
  beforeEach(() => mocks.queryRaw.mockReset());

  it("available is what has cleared its hold and not been paid out", async () => {
    mocks.queryRaw.mockResolvedValueOnce([row]);
    const s = await getEarningsSummary("t", 0, new Date("2026-03-11T08:00:00Z"));
    expect(s.balances).toMatchObject({ totalEarned: 1050, pending: 350, paidOut: 200, available: 500, overpaid: 0 });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
  });

  it("reports an overpayment instead of a negative balance", async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ ...row, paidOut: 900 }]);
    const s = await getEarningsSummary("t", 0, new Date());
    expect(s.balances).toMatchObject({ available: 0, overpaid: 200 });
  });

  it("the SQL's upcoming rounding is splitRevenue's: (held * pct + 50) / 100, per class", () => {
    // Postgres integer division truncates; for non-negative operands that is floor.
    for (const [held, pct] of [[333, 30], [5, 30], [1, 30], [999, 20], [1000, 30]] as const) {
      expect(Math.floor((held * pct + 50) / 100)).toBe(splitRevenue(held, pct).commission);
    }
  });
});
