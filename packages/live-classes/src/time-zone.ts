/**
 * Time-zone arithmetic, shared by booking and the availability engine.
 *
 * Every booking instant is a UTC `Date`. Teacher availability is wall-clock
 * time in the TEACHER's IANA zone. The only safe way to compare the two is to
 * convert one into the other's frame with Intl, which knows daylight saving —
 * never by comparing formatted strings or by adding a fixed offset.
 */

/** Zone assumed for teachers who have not saved one yet. */
export const DEFAULT_TEACHER_TIME_ZONE = process.env.DEFAULT_TEACHER_TIME_ZONE || "Asia/Kolkata";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const formatters = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function resolveTeacherTimeZone(timeZone: string | null | undefined): string {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TEACHER_TIME_ZONE;
}

export interface WallClock {
  year: number;
  month: number;
  day: number;
  /** Minutes after local midnight. */
  minutes: number;
  /** 0 = Sunday. */
  dayOfWeek: number;
}

/** Wall-clock fields of `instant` as seen in `timeZone`. */
export function wallClock(instant: Date, timeZone: string): WallClock {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    minutes: (Number(p.hour) % 24) * 60 + Number(p.minute),
    dayOfWeek: WEEKDAYS.indexOf(p.weekday ?? ""),
  };
}

/** The UTC instant at which it is `minutes` past midnight on y-m-d in `timeZone`. */
export function zonedToUtc(year: number, month: number, day: number, minutes: number, timeZone: string): Date {
  const asUtc = Date.UTC(year, month - 1, day, 0, minutes);
  const offsetAt = (t: number) => {
    const w = wallClock(new Date(t), timeZone);
    return Date.UTC(w.year, w.month - 1, w.day, 0, w.minutes) - Math.floor(t / 60_000) * 60_000;
  };
  // Twice, so an instant whose offset differs from the guess's (a DST
  // boundary between them) still lands on the right wall-clock time.
  const first = asUtc - offsetAt(asUtc);
  return new Date(asUtc - offsetAt(first));
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h! * 60 + m! : NaN;
}

// ── Calendar dates ("YYYY-MM-DD") ──────────────────────────────────────────

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDateKey(key: string): { year: number; month: number; day: number } | null {
  const m = DATE_KEY.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  // Rejects 2026-02-31, which Date.UTC would silently roll into March.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function isDateKey(value: unknown): value is string {
  return typeof value === "string" && parseDateKey(value) !== null;
}

export function dateKeyOf(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The calendar date `instant` falls on in `timeZone`. */
export function localDateKey(instant: Date, timeZone: string): string {
  const w = wallClock(instant, timeZone);
  return dateKeyOf(w.year, w.month, w.day);
}

export function addDaysToDateKey(key: string, days: number): string {
  const p = parseDateKey(key)!;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return dateKeyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** 0 = Sunday. A date's weekday does not depend on any zone. */
export function weekdayOfDateKey(key: string): number {
  const p = parseDateKey(key)!;
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetweenDateKeys(a: string, b: string): number {
  const pa = parseDateKey(a)!;
  const pb = parseDateKey(b)!;
  return Math.round((Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day)) / 86_400_000);
}

/** UTC instant of local midnight at the start of `dateKey` in `timeZone`. */
export function startOfLocalDay(dateKey: string, timeZone: string): Date {
  const p = parseDateKey(dateKey)!;
  return zonedToUtc(p.year, p.month, p.day, 0, timeZone);
}
