/**
 * A teacher's weekly hours as someone in another zone would live them.
 *
 * Weekly hours are wall-clock time in the teacher's zone, so there is no fixed
 * difference to apply: each window is placed on its next real date, converted,
 * and read back on the viewer's clock. That keeps daylight saving right for the
 * coming week and moves windows to the day they actually fall on.
 */
import { toMinutes, wallClock, zonedToUtc } from "./time-zone";

export interface WeeklyWindow {
  /** 0 = Sunday, in the teacher's zone. */
  dayOfWeek: number;
  /** "HH:MM" */
  startTime: string;
  endTime: string;
}

export interface ShownWindow {
  /** 0 = Sunday, in the zone being shown. */
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  /** The window runs past midnight in the zone being shown. */
  endsNextDay: boolean;
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function weeklyHoursInZone(windows: WeeklyWindow[], fromZone: string, toZone: string, now: Date = new Date()): ShownWindow[] {
  const today = wallClock(now, fromZone);
  return windows
    .map((w) => {
      const ahead = (w.dayOfWeek - today.dayOfWeek + 7) % 7;
      const date = new Date(Date.UTC(today.year, today.month - 1, today.day + ahead));
      const at = (time: string) =>
        wallClock(zonedToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), toMinutes(time), fromZone), toZone);
      const start = at(w.startTime);
      const end = at(w.endTime);
      return {
        dayOfWeek: start.dayOfWeek,
        startTime: clock(start.minutes),
        endTime: clock(end.minutes),
        // Ending exactly at midnight is not "the next day" to a reader.
        endsNextDay: end.dayOfWeek !== start.dayOfWeek && end.minutes !== 0,
      };
    })
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
}
