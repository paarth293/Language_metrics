import { describe, expect, it } from "vitest";
import {
  dayProblem,
  dayState,
  dayTone,
  draftFromWeekly,
  newInterval,
  outcomeOf,
  weekProblems,
  weeklyFromDraft,
  weeklyMinutes,
} from "./availability-model";

const WEEKLY = [
  { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }, // Monday
  { dayOfWeek: 2, startTime: "14:00", endTime: "18:00" }, // Tuesday
];

describe("weekly draft", () => {
  it("round-trips the server's intervals, sorted, Monday first", () => {
    const back = weeklyFromDraft(draftFromWeekly([WEEKLY[1]!, WEEKLY[0]!, { dayOfWeek: 1, startTime: "15:00", endTime: "17:00" }]));
    expect(back).toEqual([
      { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" },
      { dayOfWeek: 1, startTime: "15:00", endTime: "17:00" },
      { dayOfWeek: 2, startTime: "14:00", endTime: "18:00" },
    ]);
    expect(weeklyMinutes(back)).toBe(180 + 120 + 240);
  });

  it("flags an end before the start and overlapping ranges", () => {
    expect(dayProblem([newInterval("10:00", "09:00")])).toMatch(/after the start/);
    expect(dayProblem([newInterval("09:00", "11:00"), newInterval("10:30", "12:00")])).toMatch(/overlap/);
    expect(dayProblem([newInterval("09:00", "11:00"), newInterval("11:00", "12:00")])).toBeNull();
    expect(dayProblem([])).toBeNull();
  });

  it("reports problems per day", () => {
    const draft = draftFromWeekly(WEEKLY);
    draft[1] = [newInterval("09:00", "08:00")];
    expect(Object.keys(weekProblems(draft))).toEqual(["1"]);
  });
});

describe("dayState reads the same rules as the booking engine", () => {
  // 2026-12-14 is a Monday, 2026-12-15 a Tuesday, 2026-12-16 a Wednesday.
  const session = (start: string, end: string, status = "SCHEDULED") => ({
    id: start,
    status,
    scheduledStart: start,
    scheduledEnd: end,
    booking: { id: "b", status: "CONFIRMED", type: "HOURLY" },
    student: { userId: "u", name: "Aiko" },
  });

  it("is open on a working day and off on another", () => {
    expect(dayTone(dayState("2026-12-14", WEEKLY, [], [], [], "UTC"))).toBe("open");
    expect(dayTone(dayState("2026-12-16", WEEKLY, [], [], [], "UTC"))).toBe("off");
  });

  it("a whole-day block wins over the weekly hours", () => {
    const s = dayState("2026-12-14", WEEKLY, [{ date: "2026-12-14", kind: "BLOCK", startMinute: null, endMinute: null }], [], [], "UTC");
    expect(s.blocked).toBe(true);
    expect(dayTone(s)).toBe("blocked");
  });

  it("extra hours open an otherwise-off day, and ONLY replaces the weekly hours", () => {
    const extra = dayState("2026-12-16", WEEKLY, [{ date: "2026-12-16", kind: "EXTRA", startMinute: 600, endMinute: 660 }], [], [], "UTC");
    expect(extra.windows).toEqual([{ start: 600, end: 660 }]);
    const only = dayState("2026-12-14", WEEKLY, [{ date: "2026-12-14", kind: "ONLY", startMinute: 780, endMinute: 840 }], [], [], "UTC");
    expect(only.windows).toEqual([{ start: 780, end: 840 }]);
  });

  it("buckets classes and holds by the teacher's own date, not UTC's", () => {
    // 20:00 UTC on the 14th is already the 15th in Kolkata (01:30).
    const late = session("2026-12-14T20:00:00.000Z", "2026-12-14T21:00:00.000Z");
    expect(dayState("2026-12-14", WEEKLY, [], [late], [], "UTC").booked).toHaveLength(1);
    expect(dayState("2026-12-14", WEEKLY, [], [late], [], "Asia/Kolkata").booked).toHaveLength(0);
    expect(dayState("2026-12-15", WEEKLY, [], [late], [], "Asia/Kolkata").booked).toHaveLength(1);
    const hold = { id: "h", startAt: "2026-12-14T09:00:00.000Z", endAt: "2026-12-14T10:00:00.000Z" };
    expect(dayTone(dayState("2026-12-14", WEEKLY, [], [], [hold], "UTC"))).toBe("booked");
  });

  it("ignores cancelled classes", () => {
    const gone = session("2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z", "CANCELLED");
    expect(dayState("2026-12-14", WEEKLY, [], [gone], [], "UTC").booked).toHaveLength(0);
  });
});

describe("outcomeOf", () => {
  const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("reads success, conflict and validation answers", async () => {
    expect((await outcomeOf(res(200, { ok: 1 }), "x")).kind).toBe("ok");
    const conflict = await outcomeOf(res(409, { code: "SCHEDULE_CONFLICT", error: "1 booked class", conflicts: [{ sessionId: "s" }] }), "x");
    expect(conflict).toMatchObject({ kind: "conflict", conflicts: [{ sessionId: "s" }] });
    expect(await outcomeOf(res(400, { errors: ["a.", "b."] }), "x")).toEqual({ kind: "error", message: "a. b." });
    expect(await outcomeOf(res(500, {}), "fallback")).toEqual({ kind: "error", message: "fallback" });
  });
});
