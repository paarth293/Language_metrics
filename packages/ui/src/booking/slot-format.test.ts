import { describe, expect, it } from "vitest";
import { addDays, addMonths, countdown, dateKeyInZone, formatTimeRange, longDate, monthGrid, zoneLabel } from "./slot-format";

describe("monthGrid", () => {
  it("starts weeks on Monday and pads with neighbouring days", () => {
    const grid = monthGrid(2026, 12); // 1 Dec 2026 is a Tuesday
    expect(grid[0]!.map((c) => c.key)).toEqual([
      "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06",
    ]);
    expect(grid[0]![0]!.inMonth).toBe(false);
    expect(grid[0]![1]!.inMonth).toBe(true);
    expect(grid.length).toBe(5);
    expect(grid.every((w) => w.length === 7)).toBe(true);
  });

  it("handles a month that needs six rows and leap years", () => {
    expect(monthGrid(2026, 8).length).toBe(6); // Aug 2026 starts on Saturday
    const feb = monthGrid(2028, 2).flat().filter((c) => c.inMonth);
    expect(feb).toHaveLength(29);
  });
});

describe("date keys", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("adds months across a year end", () => {
    expect(addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
  });
  it("reads the calendar date in the given zone, not the browser's", () => {
    const instant = new Date("2026-12-09T20:00:00Z");
    expect(dateKeyInZone(instant, "Asia/Kolkata")).toBe("2026-12-10"); // 01:30 next day
    expect(dateKeyInZone(instant, "America/New_York")).toBe("2026-12-09");
    expect(dateKeyInZone(instant, "Pacific/Auckland")).toBe("2026-12-10");
  });
  it("names a weekday from the key alone", () => {
    expect(longDate("2026-12-14", "en-GB")).toBe("Monday 14 December");
  });
});

describe("time formatting", () => {
  it("formats a range in the requested zone", () => {
    const r = formatTimeRange("2026-12-14T03:30:00Z", "2026-12-14T04:15:00Z", "Asia/Kolkata", "en-US");
    expect(r.replace(/ /g, " ")).toBe("9:00 AM – 9:45 AM");
    const ny = formatTimeRange("2026-12-14T03:30:00Z", "2026-12-14T04:15:00Z", "America/New_York", "en-US");
    expect(ny.replace(/ /g, " ")).toBe("10:30 PM – 11:15 PM");
  });
  it("labels a zone with its offset", () => {
    expect(zoneLabel("Asia/Kolkata", new Date("2026-12-14T00:00:00Z"))).toContain("Asia/Kolkata");
    expect(zoneLabel("America/Los_Angeles")).toContain("America/Los Angeles");
  });
});

describe("countdown", () => {
  it("counts down to zero and never goes negative", () => {
    expect(countdown(65_000, 0)).toEqual({ text: "1:05", seconds: 65 });
    expect(countdown(1_000, 5_000)).toEqual({ text: "0:00", seconds: 0 });
  });
});
