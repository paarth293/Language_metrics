import { describe, expect, it } from "vitest";
import { weeklyHoursInZone } from "./weekly-hours";

// Friday 11 December 2026.
const winter = new Date("2026-12-11T06:00:00Z");
const monday = [{ dayOfWeek: 1, startTime: "09:00", endTime: "11:00" }];

describe("weeklyHoursInZone", () => {
  it("leaves hours alone in the teacher's own zone", () => {
    expect(weeklyHoursInZone(monday, "Asia/Kolkata", "Asia/Kolkata", winter)).toEqual([
      { dayOfWeek: 1, startTime: "09:00", endTime: "11:00", endsNextDay: false },
    ]);
  });

  it("moves an Indian Monday morning to Sunday evening in New York", () => {
    expect(weeklyHoursInZone(monday, "Asia/Kolkata", "America/New_York", winter)).toEqual([
      { dayOfWeek: 0, startTime: "22:30", endTime: "00:30", endsNextDay: true },
    ]);
  });

  it("follows daylight saving for the week being shown", () => {
    const summer = new Date("2026-07-10T06:00:00Z");
    expect(weeklyHoursInZone(monday, "Asia/Kolkata", "America/New_York", summer)[0]).toMatchObject({
      dayOfWeek: 0,
      startTime: "23:30",
    });
  });

  it("converts between two zones that are both away from India", () => {
    expect(weeklyHoursInZone(monday, "Asia/Dubai", "Europe/London", winter)).toEqual([
      { dayOfWeek: 1, startTime: "05:00", endTime: "07:00", endsNextDay: false },
    ]);
  });

  it("does not call a window ending at midnight overnight", () => {
    const evening = [{ dayOfWeek: 1, startTime: "16:00", endTime: "18:00" }];
    // 18:00 in Dubai is 14:00 UTC; Singapore reads 20:00–22:00, Auckland 01:00–03:00 next day.
    expect(weeklyHoursInZone(evening, "Asia/Dubai", "Asia/Singapore", winter)[0]).toMatchObject({ endsNextDay: false });
    expect(weeklyHoursInZone([{ dayOfWeek: 1, startTime: "18:00", endTime: "20:00" }], "Asia/Dubai", "Asia/Singapore", winter)[0]).toEqual({
      dayOfWeek: 1,
      startTime: "22:00",
      endTime: "00:00",
      endsNextDay: false,
    });
  });
});
