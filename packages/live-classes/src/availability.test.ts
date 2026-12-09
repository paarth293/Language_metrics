import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCHEDULE_PREFERENCES,
  fitsOpenTime,
  findBookableSlot,
  findScheduleConflicts,
  generateSlots,
  windowsForDate,
  type AvailabilityInput,
  type DateException,
  type SchedulePreferences,
} from "./availability";
import { localDateKey, parseDateKey, startOfLocalDay, zonedToUtc } from "./time-zone";

// Sunday 2026-12-06 12:00 UTC. Monday 2026-12-07 is the first teaching day below.
const NOW = new Date("2026-12-06T12:00:00Z");
const IST = "Asia/Kolkata";

const prefs = (over: Partial<SchedulePreferences> = {}): SchedulePreferences => ({
  ...DEFAULT_SCHEDULE_PREFERENCES,
  minNoticeMinutes: 0,
  ...over,
});

const input = (over: Partial<AvailabilityInput> = {}): AvailabilityInput => ({
  now: NOW,
  timeZone: IST,
  weekly: [
    { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" },
    { dayOfWeek: 2, startTime: "14:00", endTime: "18:00" },
  ],
  exceptions: [],
  busy: [],
  preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 60 }),
  ...over,
});

/** Slot starts as teacher-local "YYYY-MM-DD HH:MM" for readable assertions. */
function local(slots: { startAt: Date }[], tz: string) {
  return slots.map((s) => {
    const f = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(s.startAt);
    const p = Object.fromEntries(f.map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  });
}

const query = (from: string, to: string, durationMinutes = 45) => ({ fromDate: from, toDate: to, durationMinutes });

describe("generateSlots: weekly schedule", () => {
  it("cuts Monday 09:00-12:00 into 45-minute classes an hour apart", () => {
    const slots = generateSlots(input(), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).toEqual(["2026-12-07 09:00", "2026-12-07 10:00", "2026-12-07 11:00"]);
    expect(slots[0]!.endAt.getTime() - slots[0]!.startAt.getTime()).toBe(45 * 60_000);
  });

  it("never offers a class that would run past the end of the window", () => {
    // 11:00 + 90 minutes = 12:30 > 12:00.
    const slots = generateSlots(input({ preferences: prefs({ classMinutes: 90, slotIntervalMinutes: 30 }) }), query("2026-12-07", "2026-12-07", 90));
    expect(local(slots, IST)).toEqual(["2026-12-07 09:00", "2026-12-07 10:30"]);
  });

  it("returns nothing on a day the teacher does not work", () => {
    expect(generateSlots(input(), query("2026-12-09", "2026-12-09"))).toEqual([]); // Wednesday
  });

  it("supports several intervals on one day", () => {
    const slots = generateSlots(
      input({ weekly: [
        { dayOfWeek: 1, startTime: "09:00", endTime: "10:00" },
        { dayOfWeek: 1, startTime: "14:00", endTime: "15:00" },
      ] }),
      query("2026-12-07", "2026-12-07")
    );
    expect(local(slots, IST)).toEqual(["2026-12-07 09:00", "2026-12-07 14:00"]);
  });

  it("never generates overlapping slots, whatever interval the teacher asks for", () => {
    const slots = generateSlots(input({ preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 15 }) }), query("2026-12-07", "2026-12-14"));
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i]!.startAt.getTime()).toBeGreaterThanOrEqual(slots[i - 1]!.endAt.getTime());
    }
    expect(slots.length).toBeGreaterThan(0);
  });

  it("keeps the buffer between consecutive slots", () => {
    const slots = generateSlots(input({ preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 15, bufferMinutes: 15 }) }), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).toEqual(["2026-12-07 09:00", "2026-12-07 10:00", "2026-12-07 11:00"]);
  });
});

describe("generateSlots: bookings, holds and buffer", () => {
  const class10 = { start: new Date("2026-12-07T04:30:00Z"), end: new Date("2026-12-07T05:15:00Z"), kind: "CLASS" as const }; // 10:00-10:45 IST

  it("removes a slot that is already booked", () => {
    const slots = generateSlots(input({ busy: [class10] }), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).toEqual(["2026-12-07 09:00", "2026-12-07 11:00"]);
  });

  it("treats someone's live hold exactly like a booking", () => {
    const slots = generateSlots(input({ busy: [{ ...class10, kind: "HOLD" }] }), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).not.toContain("2026-12-07 10:00");
  });

  it("clears the buffer around a booked class", () => {
    // 15-minute buffer: 09:00-09:45 ends exactly 15 minutes before 10:00, fine; 11:00 starts 15 after 10:45, fine.
    const ok = generateSlots(input({ busy: [class10], preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 60, bufferMinutes: 15 }) }), query("2026-12-07", "2026-12-07"));
    expect(local(ok, IST)).toEqual(["2026-12-07 09:00", "2026-12-07 11:00"]);
    // 30-minute buffer swallows both neighbours.
    const tight = generateSlots(input({ busy: [class10], preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 75, bufferMinutes: 30 }) }), query("2026-12-07", "2026-12-07"));
    expect(local(tight, IST)).toEqual([]);
  });

  it("stops offering a day once the daily cap is reached", () => {
    const capped = input({ busy: [class10], preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 60, maxBookingsPerDay: 1 }) });
    expect(generateSlots(capped, query("2026-12-07", "2026-12-07"))).toEqual([]);
  });
});

describe("generateSlots: booking window", () => {
  it("drops slots inside the minimum notice period", () => {
    // "now" is 08:00 IST Monday; 3 hours notice => nothing before 11:00.
    const now = new Date("2026-12-07T02:30:00Z");
    const slots = generateSlots(input({ now, preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 60, minNoticeMinutes: 180 }) }), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).toEqual(["2026-12-07 11:00"]);
  });

  it("never offers a time that has already passed", () => {
    const now = new Date("2026-12-07T05:00:00Z"); // 10:30 IST Monday
    const slots = generateSlots(input({ now }), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).toEqual(["2026-12-07 11:00"]);
  });

  it("stops at the maximum advance period", () => {
    const slots = generateSlots(input({ preferences: prefs({ classMinutes: 45, slotIntervalMinutes: 60, maxAdvanceDays: 7 }) }), query("2026-12-01", "2027-01-31"));
    // Window is 2026-12-06 .. 2026-12-13: Mon 7th, Tue 8th, Mon 14th is out.
    expect(new Set(slots.map((s) => s.date))).toEqual(new Set(["2026-12-07", "2026-12-08"]));
  });
});

describe("date exceptions", () => {
  const ex = (e: Partial<DateException> & Pick<DateException, "kind">): DateException => ({
    date: "2026-12-07", startMinute: null, endMinute: null, ...e,
  });

  it("a whole-day BLOCK removes the day without touching the weekly schedule", () => {
    const i = input({ exceptions: [ex({ kind: "BLOCK", reason: "HOLIDAY" })] });
    expect(generateSlots(i, query("2026-12-07", "2026-12-07"))).toEqual([]);
    expect(local(generateSlots(i, query("2026-12-14", "2026-12-14")), IST)).toHaveLength(3); // next Monday untouched
  });

  it("an interval BLOCK removes only that time", () => {
    const i = input({ exceptions: [ex({ kind: "BLOCK", startMinute: 10 * 60, endMinute: 11 * 60 })] });
    expect(local(generateSlots(i, query("2026-12-07", "2026-12-07")), IST)).toEqual(["2026-12-07 09:00", "2026-12-07 11:00"]);
  });

  it("EXTRA adds a window to a day the teacher does not normally work", () => {
    const i = input({ exceptions: [ex({ date: "2026-12-09", kind: "EXTRA", startMinute: 16 * 60, endMinute: 18 * 60 })] });
    expect(local(generateSlots(i, query("2026-12-09", "2026-12-09")), IST)).toEqual(["2026-12-09 16:00", "2026-12-09 17:00"]);
  });

  it("ONLY replaces the weekly schedule for that date", () => {
    const i = input({ exceptions: [ex({ kind: "ONLY", startMinute: 15 * 60, endMinute: 16 * 60 })] });
    expect(local(generateSlots(i, query("2026-12-07", "2026-12-07")), IST)).toEqual(["2026-12-07 15:00"]);
  });

  it("BLOCK always wins over EXTRA and ONLY", () => {
    const i = input({ exceptions: [
      ex({ kind: "ONLY", startMinute: 15 * 60, endMinute: 17 * 60 }),
      ex({ kind: "EXTRA", startMinute: 18 * 60, endMinute: 19 * 60 }),
      ex({ kind: "BLOCK", startMinute: 15 * 60, endMinute: 16 * 60 }),
    ] });
    expect(local(generateSlots(i, query("2026-12-07", "2026-12-07")), IST)).toEqual(["2026-12-07 16:00", "2026-12-07 18:00"]);
  });

  it("windowsForDate merges touching and overlapping intervals", () => {
    const w = windowsForDate("2026-12-07", [{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }], [
      ex({ kind: "EXTRA", startMinute: 600, endMinute: 660 }),
    ]);
    expect(w).toEqual([{ start: 540, end: 660 }]);
  });
});

describe("time zones", () => {
  it("reads weekly times in the teacher's zone, so the same schedule is a different instant elsewhere", () => {
    const kolkata = generateSlots(input(), query("2026-12-07", "2026-12-07"))[0]!;
    const london = generateSlots(input({ timeZone: "Europe/London" }), query("2026-12-07", "2026-12-07"))[0]!;
    expect(kolkata.startAt.toISOString()).toBe("2026-12-07T03:30:00.000Z");
    expect(london.startAt.toISOString()).toBe("2026-12-07T09:00:00.000Z");
  });

  it("a Kolkata 07:00 slot falls on the previous calendar date for a student in New York", () => {
    const slot = generateSlots(input({ weekly: [{ dayOfWeek: 1, startTime: "07:00", endTime: "08:00" }] }), query("2026-12-07", "2026-12-07"))[0]!;
    expect(slot.date).toBe("2026-12-07");
    expect(localDateKey(slot.startAt, "America/New_York")).toBe("2026-12-06");
  });

  it("holds the wall-clock time across the spring-forward change in New York", () => {
    // US clocks jump on Sunday 2026-03-08. A Sunday 09:00 slot is EDT (UTC-4)...
    const sun = generateSlots(
      input({ now: new Date("2026-03-01T00:00:00Z"), timeZone: "America/New_York", weekly: [{ dayOfWeek: 0, startTime: "09:00", endTime: "10:00" }] }),
      query("2026-03-08", "2026-03-08")
    )[0]!;
    expect(sun.startAt.toISOString()).toBe("2026-03-08T13:00:00.000Z");
    // ...and the Sunday before was still EST (UTC-5): same wall time, different UTC hour.
    const before = generateSlots(
      input({ now: new Date("2026-03-01T00:00:00Z"), timeZone: "America/New_York", weekly: [{ dayOfWeek: 0, startTime: "09:00", endTime: "10:00" }] }),
      query("2026-03-01", "2026-03-01")
    )[0]!;
    expect(before.startAt.toISOString()).toBe("2026-03-01T14:00:00.000Z");
  });

  it("holds the wall-clock time across the fall-back change", () => {
    const after = generateSlots(
      input({ now: new Date("2026-10-25T00:00:00Z"), timeZone: "America/New_York", weekly: [{ dayOfWeek: 0, startTime: "09:00", endTime: "10:00" }] }),
      query("2026-11-01", "2026-11-01")
    )[0]!;
    expect(after.startAt.toISOString()).toBe("2026-11-01T14:00:00.000Z"); // EST again
  });

  it("compares instants, not formatted times: the same instant clashes whatever zone shows it", () => {
    const busy = [{ start: new Date("2026-12-07T03:30:00Z"), end: new Date("2026-12-07T04:15:00Z"), kind: "CLASS" as const }];
    const slots = generateSlots(input({ busy }), query("2026-12-07", "2026-12-07"));
    expect(local(slots, IST)).toEqual(["2026-12-07 10:00", "2026-12-07 11:00"]);
  });
});

describe("findBookableSlot / fitsOpenTime", () => {
  it("accepts exactly a generated slot", () => {
    expect(findBookableSlot(input(), new Date("2026-12-07T03:30:00Z"), 45)).not.toBeNull();
  });

  it("refuses a time that is inside a window but off the grid", () => {
    expect(findBookableSlot(input(), new Date("2026-12-07T03:45:00Z"), 45)).toBeNull();
  });

  it("refuses a booked, blocked or out-of-hours time", () => {
    const busy = [{ start: new Date("2026-12-07T03:30:00Z"), end: new Date("2026-12-07T04:15:00Z"), kind: "CLASS" as const }];
    expect(findBookableSlot(input({ busy }), new Date("2026-12-07T03:30:00Z"), 45)).toBeNull();
    expect(findBookableSlot(input(), new Date("2026-12-07T10:00:00Z"), 45)).toBeNull(); // 15:30 IST Monday: closed
    expect(findBookableSlot(input(), new Date("not a date"), 45)).toBeNull();
  });

  it("fitsOpenTime allows an off-grid start inside the window but still refuses clashes", () => {
    expect(fitsOpenTime(input(), new Date("2026-12-07T03:45:00Z"), 45)).toBe(true);
    const busy = [{ start: new Date("2026-12-07T03:30:00Z"), end: new Date("2026-12-07T04:15:00Z"), kind: "CLASS" as const }];
    expect(fitsOpenTime(input({ busy }), new Date("2026-12-07T03:45:00Z"), 45)).toBe(false);
  });
});

describe("findScheduleConflicts", () => {
  const booked = { id: "c1", start: new Date("2026-12-07T04:30:00Z"), end: new Date("2026-12-07T05:15:00Z") }; // Mon 10:00 IST

  it("is clear when the class still sits inside an open window", () => {
    expect(findScheduleConflicts([booked], input().weekly, [], IST)).toEqual([]);
  });

  it("flags a class a new weekly schedule no longer covers", () => {
    const shorter = [{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }];
    expect(findScheduleConflicts([booked], shorter, [], IST)).toEqual([booked]);
  });

  it("flags a class on a newly blocked day", () => {
    const block: DateException[] = [{ date: "2026-12-07", kind: "BLOCK", startMinute: null, endMinute: null }];
    expect(findScheduleConflicts([booked], input().weekly, block, IST)).toEqual([booked]);
  });
});

describe("zonedToUtc round trip", () => {
  it("startOfLocalDay is local midnight", () => {
    expect(startOfLocalDay("2026-12-07", IST).toISOString()).toBe("2026-12-06T18:30:00.000Z");
    const p = parseDateKey("2026-12-07")!;
    expect(zonedToUtc(p.year, p.month, p.day, 24 * 60, IST).toISOString()).toBe("2026-12-07T18:30:00.000Z");
  });
});
