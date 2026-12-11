/**
 * The availability engine — the ONE place that decides which slots exist.
 *
 * Pure: no database, no clock, no I/O. It is handed everything it needs
 * (the teacher's schedule, exceptions, busy time, preferences and "now") and
 * returns the slots that can genuinely be booked. The student date picker, the
 * slot list, the reservation check, the booking transaction, reschedule and
 * the teacher's conflict warning all call this file, so they cannot disagree.
 *
 * ── How a day's bookable time is built ─────────────────────────────────────
 * For one teacher-local calendar date:
 *   1. Start from the weekly intervals for that weekday.
 *   2. If the date has ONLY exceptions, they REPLACE the weekly intervals.
 *   3. EXTRA exceptions are added on top.
 *   4. BLOCK exceptions (whole day or one interval) are subtracted. A block
 *      always wins over anything that adds time.
 * That leaves the day's "windows". Slots are then cut out of each window:
 *   • on a fixed grid starting at the window start, stepping by
 *     max(slotInterval, classLength + buffer) so slots never overlap;
 *   • kept only if the whole class fits inside the window;
 *   • dropped if it clashes with a class or hold, widened by the buffer;
 *   • dropped if it starts before now + minimum notice, or after the
 *     maximum advance period;
 *   • dropped for the whole day once the daily booking cap is reached.
 *
 * ── Time ───────────────────────────────────────────────────────────────────
 * Windows are wall-clock minutes in the teacher's zone and are converted to
 * UTC instants per date (so a daylight-saving change inside a day is honoured).
 * Every comparison after that is between Dates; no formatted string is ever
 * compared.
 */
import {
  addDaysToDateKey,
  daysBetweenDateKeys,
  isRepeatedWallTime,
  localDateKey,
  startOfLocalDay,
  parseDateKey,
  toMinutes,
  weekdayOfDateKey,
  zonedToUtc,
} from "./time-zone";

export interface SchedulePreferences {
  classMinutes: number;
  slotIntervalMinutes: number;
  bufferMinutes: number;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  maxBookingsPerDay: number | null;
}

/** What a teacher who has never opened the settings gets. */
export const DEFAULT_SCHEDULE_PREFERENCES: SchedulePreferences = {
  classMinutes: 60,
  slotIntervalMinutes: 60,
  bufferMinutes: 0,
  minNoticeMinutes: 120,
  maxAdvanceDays: 60,
  maxBookingsPerDay: null,
};

export interface WeeklyInterval {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export type ExceptionKind = "BLOCK" | "EXTRA" | "ONLY";

export interface DateException {
  id?: string;
  /** Teacher-local calendar date, YYYY-MM-DD. */
  date: string;
  kind: ExceptionKind;
  /** Minutes after local midnight; both null on a BLOCK means the whole day. */
  startMinute: number | null;
  endMinute: number | null;
  reason?: string | null;
  note?: string | null;
}

export interface BusyInterval {
  start: Date;
  end: Date;
  kind: "CLASS" | "HOLD";
}

export interface AvailabilityInput {
  now: Date;
  /** The teacher's IANA zone. */
  timeZone: string;
  weekly: WeeklyInterval[];
  exceptions: DateException[];
  /** Scheduled classes and live holds. The caller leaves out its own. */
  busy: BusyInterval[];
  preferences: SchedulePreferences;
}

export interface MinuteWindow {
  start: number;
  end: number;
}

export interface Slot {
  startAt: Date;
  endAt: Date;
  /** Teacher-local date the slot starts on, YYYY-MM-DD. */
  date: string;
}

// ── Windows ────────────────────────────────────────────────────────────────

function mergeWindows(windows: MinuteWindow[]): MinuteWindow[] {
  const sorted = windows.filter((w) => w.end > w.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: MinuteWindow[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
  }
  return out;
}

function subtractWindows(from: MinuteWindow[], cut: MinuteWindow[]): MinuteWindow[] {
  let result = from;
  for (const c of cut) {
    const next: MinuteWindow[] = [];
    for (const w of result) {
      if (c.end <= w.start || c.start >= w.end) {
        next.push(w);
        continue;
      }
      if (c.start > w.start) next.push({ start: w.start, end: c.start });
      if (c.end < w.end) next.push({ start: c.end, end: w.end });
    }
    result = next;
  }
  return result;
}

/** The teacher's open windows (minutes after local midnight) on one date. */
export function windowsForDate(
  dateKey: string,
  weekly: WeeklyInterval[],
  exceptions: DateException[]
): MinuteWindow[] {
  const dayExceptions = exceptions.filter((e) => e.date === dateKey);
  const only = dayExceptions.filter((e) => e.kind === "ONLY" && e.startMinute !== null && e.endMinute !== null);
  const dow = weekdayOfDateKey(dateKey);

  let windows: MinuteWindow[] =
    only.length > 0
      ? only.map((e) => ({ start: e.startMinute!, end: e.endMinute! }))
      : weekly
          .filter((w) => w.dayOfWeek === dow)
          .map((w) => ({ start: toMinutes(w.startTime), end: toMinutes(w.endTime) }))
          .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));

  for (const e of dayExceptions) {
    if (e.kind === "EXTRA" && e.startMinute !== null && e.endMinute !== null) {
      windows.push({ start: e.startMinute, end: e.endMinute });
    }
  }
  windows = mergeWindows(windows);

  const blocks = dayExceptions
    .filter((e) => e.kind === "BLOCK")
    .map((e) =>
      e.startMinute === null || e.endMinute === null
        ? { start: 0, end: 24 * 60 }
        : { start: e.startMinute, end: e.endMinute }
    );
  return subtractWindows(windows, blocks);
}

/** True when the whole date is blocked (a holiday or leave day). */
export function isDateBlocked(dateKey: string, exceptions: DateException[]): boolean {
  return exceptions.some((e) => e.date === dateKey && e.kind === "BLOCK" && e.startMinute === null);
}

// ── Slots ──────────────────────────────────────────────────────────────────

/** Class length that governs slot spacing: never below the grid step. */
export function slotStepMinutes(prefs: SchedulePreferences, durationMinutes: number): number {
  return Math.max(prefs.slotIntervalMinutes, durationMinutes + prefs.bufferMinutes);
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export interface SlotQuery {
  /** First teacher-local date to consider, YYYY-MM-DD (inclusive). */
  fromDate: string;
  /** Last teacher-local date to consider (inclusive). */
  toDate: string;
  durationMinutes: number;
}

/** Every bookable slot in the range, soonest first. */
export function generateSlots(input: AvailabilityInput, query: SlotQuery): Slot[] {
  const { now, timeZone, weekly, exceptions, busy, preferences: prefs } = input;
  const { durationMinutes } = query;
  if (!(durationMinutes > 0)) return [];

  const today = localDateKey(now, timeZone);
  const lastAllowed = addDaysToDateKey(today, prefs.maxAdvanceDays);
  const first = query.fromDate < today ? today : query.fromDate;
  const last = query.toDate > lastAllowed ? lastAllowed : query.toDate;
  if (!parseDateKey(first) || !parseDateKey(last) || first > last) return [];

  const earliest = now.getTime() + prefs.minNoticeMinutes * 60_000;
  const latest = now.getTime() + prefs.maxAdvanceDays * 86_400_000;
  const stepMs = slotStepMinutes(prefs, durationMinutes) * 60_000;
  const durationMs = durationMinutes * 60_000;
  const bufferMs = prefs.bufferMinutes * 60_000;

  // Busy time, bucketed by the teacher-local date it starts on, for the cap.
  const startsPerDate = new Map<string, number>();
  for (const b of busy) {
    const key = localDateKey(b.start, timeZone);
    startsPerDate.set(key, (startsPerDate.get(key) ?? 0) + 1);
  }

  const slots: Slot[] = [];
  const span = daysBetweenDateKeys(first, last);
  for (let i = 0; i <= span; i++) {
    const date = addDaysToDateKey(first, i);
    if (prefs.maxBookingsPerDay !== null && (startsPerDate.get(date) ?? 0) >= prefs.maxBookingsPerDay) continue;

    const p = parseDateKey(date)!;
    for (const w of windowsForDate(date, weekly, exceptions)) {
      const windowStart = zonedToUtc(p.year, p.month, p.day, w.start, timeZone).getTime();
      const windowEnd = zonedToUtc(p.year, p.month, p.day, w.end, timeZone).getTime();
      for (let s = windowStart; s + durationMs <= windowEnd; s += stepMs) {
        if (s < earliest || s > latest) continue;
        // When clocks go back the same local time happens twice; offer it once.
        if (isRepeatedWallTime(new Date(s), timeZone)) continue;
        const e = s + durationMs;
        const clash = busy.some((b) => overlaps(s, e, b.start.getTime() - bufferMs, b.end.getTime() + bufferMs));
        if (clash) continue;
        slots.push({ startAt: new Date(s), endAt: new Date(e), date });
      }
    }
  }
  return slots.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * Is exactly this start time one of the teacher's bookable slots? The only
 * accepted answer is "yes, the engine generates it": a time that merely falls
 * inside a window but is off the slot grid is refused.
 */
export function findBookableSlot(input: AvailabilityInput, startAt: Date, durationMinutes: number): Slot | null {
  if (Number.isNaN(startAt.getTime())) return null;
  // Slots belong to a teacher-local date, so generate just the date this
  // instant falls on in the teacher's zone.
  const date = localDateKey(startAt, input.timeZone);
  const slots = generateSlots(input, { fromDate: date, toDate: date, durationMinutes });
  return slots.find((s) => s.startAt.getTime() === startAt.getTime()) ?? null;
}

/**
 * Like {@link findBookableSlot} but for a caller that picks its own start and
 * length rather than a generated slot (the mobile booking endpoint): the class
 * must sit inside the teacher's open windows, clear of every class and hold
 * (plus buffer), and respect notice, advance period and the daily cap. It does
 * not have to land on the slot grid.
 */
export function fitsOpenTime(input: AvailabilityInput, startAt: Date, durationMinutes: number): boolean {
  if (Number.isNaN(startAt.getTime()) || !(durationMinutes > 0)) return false;
  const { now, timeZone, weekly, exceptions, busy, preferences: prefs } = input;
  const s = startAt.getTime();
  const e = s + durationMinutes * 60_000;
  if (s < now.getTime() + prefs.minNoticeMinutes * 60_000) return false;
  if (s > now.getTime() + prefs.maxAdvanceDays * 86_400_000) return false;
  if (isRepeatedWallTime(startAt, timeZone)) return false;

  const date = localDateKey(startAt, timeZone);
  const p = parseDateKey(date)!;
  const inWindow = windowsForDate(date, weekly, exceptions).some((w) => {
    const ws = zonedToUtc(p.year, p.month, p.day, w.start, timeZone).getTime();
    const we = zonedToUtc(p.year, p.month, p.day, w.end, timeZone).getTime();
    return s >= ws && e <= we;
  });
  if (!inWindow) return false;

  const bufferMs = prefs.bufferMinutes * 60_000;
  if (busy.some((b) => overlaps(s, e, b.start.getTime() - bufferMs, b.end.getTime() + bufferMs))) return false;
  if (prefs.maxBookingsPerDay !== null) {
    const sameDay = busy.filter((b) => localDateKey(b.start, timeZone) === date).length;
    if (sameDay >= prefs.maxBookingsPerDay) return false;
  }
  return true;
}

// ── Conflicts with a schedule change ───────────────────────────────────────

export interface ScheduledClass {
  id: string;
  start: Date;
  end: Date;
}

/**
 * Classes already booked that a schedule would no longer cover. A class is
 * covered when it sits wholly inside one of its date's windows. Used to warn a
 * teacher before a change is saved; the classes themselves are never touched.
 */
export function findScheduleConflicts<T extends ScheduledClass>(
  classes: T[],
  weekly: WeeklyInterval[],
  exceptions: DateException[],
  timeZone: string
): T[] {
  return classes.filter((c) => {
    const date = localDateKey(c.start, timeZone);
    const p = parseDateKey(date)!;
    return !windowsForDate(date, weekly, exceptions).some((w) => {
      const ws = zonedToUtc(p.year, p.month, p.day, w.start, timeZone).getTime();
      const we = zonedToUtc(p.year, p.month, p.day, w.end, timeZone).getTime();
      return c.start.getTime() >= ws && c.end.getTime() <= we;
    });
  });
}

/** The last UTC instant covered by a teacher-local date range, for queries. */
export function dateRangeToInstants(fromDate: string, toDate: string, timeZone: string): { from: Date; to: Date } {
  return { from: startOfLocalDay(fromDate, timeZone), to: startOfLocalDay(addDaysToDateKey(toDate, 1), timeZone) };
}
