/**
 * Time-zone arithmetic shared by every app: booking, the availability engine,
 * notifications and the browser.
 *
 * Every booking instant is a UTC `Date`. Teacher availability is wall-clock
 * time in the TEACHER's IANA zone. The only safe way to compare the two is to
 * convert one into the other's frame with Intl, which knows daylight saving —
 * never by comparing formatted strings or by adding a fixed offset.
 */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const formatters = new Map<string, Intl.DateTimeFormat>();

/** Shown when nothing is saved and the browser will not say where it is. */
export const FALLBACK_TIME_ZONE = "UTC";

/**
 * An IANA zone name this runtime knows. Fixed offsets such as "+05:30" are
 * refused even though Intl accepts them: they cannot follow daylight saving.
 */
export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== "string" || timeZone.length > 64 || !/^[A-Za-z]/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The runtime's own spelling of a zone ("Asia/Kolkata" and "Asia/Calcutta" are one place). */
export function canonicalTimeZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return timeZone;
  }
}

export function sameTimeZone(a: string, b: string): boolean {
  return canonicalTimeZone(a) === canonicalTimeZone(b);
}

/** The browser's IANA zone, or null if it does not report a usable one. */
export function detectTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && isValidTimeZone(zone) ? zone : null;
  } catch {
    return null;
  }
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

const DAY_MS = 86_400_000;

/** The zone's offset from UTC, in ms, at the instant `t`. */
function offsetAt(t: number, timeZone: string): number {
  const w = wallClock(new Date(t), timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, 0, w.minutes) - Math.floor(t / 60_000) * 60_000;
}

/** Minutes east of UTC (330 for India) in `timeZone` at that moment. */
export function zoneOffsetMinutes(timeZone: string, at: Date = new Date()): number {
  return Math.round(offsetAt(at.getTime(), timeZone) / 60_000);
}

export type WallTime =
  /** Exactly one instant shows this wall-clock time. */
  | { kind: "ok"; instant: Date }
  /** Clocks showed it twice (they went back). */
  | { kind: "ambiguous"; earlier: Date; later: Date }
  /** Clocks skipped it (they went forward). `next` is the moment they jumped to. */
  | { kind: "nonexistent"; next: Date };

/** What `minutes` past midnight on y-m-d means in `timeZone`. */
export function resolveWallTime(year: number, month: number, day: number, minutes: number, timeZone: string): WallTime {
  const asUtc = Date.UTC(year, month - 1, day, 0, minutes);
  // A day either side covers both offsets of any transition near this time.
  const offsets = [...new Set([offsetAt(asUtc - DAY_MS, timeZone), offsetAt(asUtc, timeZone), offsetAt(asUtc + DAY_MS, timeZone)])];
  const matches = offsets
    .map((offset) => asUtc - offset)
    .filter((t) => t + offsetAt(t, timeZone) === asUtc)
    .sort((a, b) => a - b);

  if (matches.length === 1) return { kind: "ok", instant: new Date(matches[0]!) };
  if (matches.length > 1) {
    return { kind: "ambiguous", earlier: new Date(matches[0]!), later: new Date(matches[matches.length - 1]!) };
  }

  // Skipped. Find the transition: the first minute whose offset is the new one.
  let low = asUtc - Math.max(...offsets);
  let high = asUtc - Math.min(...offsets);
  const before = offsetAt(low, timeZone);
  while (high - low > 60_000) {
    const mid = low + Math.floor((high - low) / 120_000) * 60_000;
    if (offsetAt(mid, timeZone) === before) low = mid;
    else high = mid;
  }
  return { kind: "nonexistent", next: new Date(high) };
}

/**
 * The UTC instant at which it is `minutes` past midnight on y-m-d in
 * `timeZone`. A repeated time means its first occurrence; a skipped time means
 * the moment the clocks jumped to, so availability never starts earlier than
 * the teacher said.
 */
export function zonedToUtc(year: number, month: number, day: number, minutes: number, timeZone: string): Date {
  const r = resolveWallTime(year, month, day, minutes, timeZone);
  return r.kind === "ok" ? r.instant : r.kind === "ambiguous" ? r.earlier : r.next;
}

/**
 * Is `instant` the SECOND time the local clock showed that time? Such a time
 * cannot be told apart from the first by reading it, so it is not offered.
 */
export function isRepeatedWallTime(instant: Date, timeZone: string): boolean {
  const w = wallClock(instant, timeZone);
  const r = resolveWallTime(w.year, w.month, w.day, w.minutes, timeZone);
  return r.kind === "ambiguous" && instant.getTime() >= r.later.getTime();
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
  return Math.round((Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day)) / DAY_MS);
}

/** UTC instant of local midnight at the start of `dateKey` in `timeZone`. */
export function startOfLocalDay(dateKey: string, timeZone: string): Date {
  const p = parseDateKey(dateKey)!;
  return zonedToUtc(p.year, p.month, p.day, 0, timeZone);
}
