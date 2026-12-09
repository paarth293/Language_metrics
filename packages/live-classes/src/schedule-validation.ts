/**
 * Validation for everything a teacher can send about their schedule.
 * Plain functions returning `{ ok, errors }` so routes in either app can turn
 * the first error into a 400 without knowing the rules.
 */
import {
  DEFAULT_SCHEDULE_PREFERENCES,
  type DateException,
  type ExceptionKind,
  type SchedulePreferences,
  type WeeklyInterval,
} from "./availability";
import { isDateKey, isValidTimeZone, toMinutes } from "./time-zone";

export type Validated<T> = { ok: true; data: T } | { ok: false; errors: string[] };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_INTERVALS_PER_DAY = 8;
export const MAX_EXCEPTIONS_PER_REQUEST = 60;
export const EXCEPTION_REASONS = ["HOLIDAY", "LEAVE", "OTHER"] as const;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** "HH:MM" with 24:00 allowed as an end time only. */
function parseTime(value: unknown, allowMidnightEnd: boolean): number | null {
  if (typeof value !== "string") return null;
  if (allowMidnightEnd && value === "24:00") return 24 * 60;
  return HHMM.test(value) ? toMinutes(value) : null;
}

export function validateWeeklySchedule(input: unknown): Validated<WeeklyInterval[]> {
  if (!Array.isArray(input)) return { ok: false, errors: ["availability must be a list of intervals."] };
  if (input.length > 7 * MAX_INTERVALS_PER_DAY) return { ok: false, errors: ["Too many availability intervals."] };

  const errors: string[] = [];
  const out: WeeklyInterval[] = [];
  const perDay = new Map<number, { start: number; end: number }[]>();

  for (const raw of input) {
    if (!isObject(raw)) {
      errors.push("Each availability interval must be an object.");
      continue;
    }
    const day = raw.dayOfWeek;
    if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6) {
      errors.push("dayOfWeek must be a whole number from 0 (Sunday) to 6 (Saturday).");
      continue;
    }
    const start = parseTime(raw.startTime, false);
    const end = parseTime(raw.endTime, true);
    if (start === null || end === null) {
      errors.push(`${DAY_NAMES[day]}: times must look like 09:00.`);
      continue;
    }
    if (end <= start) {
      errors.push(`${DAY_NAMES[day]}: the end time must be after the start time.`);
      continue;
    }
    const list = perDay.get(day) ?? [];
    if (list.some((o) => start < o.end && end > o.start)) {
      errors.push(`${DAY_NAMES[day]}: two intervals overlap.`);
      continue;
    }
    list.push({ start, end });
    perDay.set(day, list);
    if (list.length > MAX_INTERVALS_PER_DAY) {
      errors.push(`${DAY_NAMES[day]}: at most ${MAX_INTERVALS_PER_DAY} intervals a day.`);
      continue;
    }
    out.push({ dayOfWeek: day, startTime: raw.startTime as string, endTime: raw.endTime as string });
  }
  return errors.length ? { ok: false, errors } : { ok: true, data: out };
}

export function validateTimeZone(value: unknown): Validated<string> {
  if (typeof value !== "string" || value.length > 64 || !isValidTimeZone(value)) {
    return { ok: false, errors: ["timeZone must be a valid IANA zone such as Asia/Kolkata."] };
  }
  return { ok: true, data: value };
}

function intField(
  raw: Record<string, unknown>,
  key: keyof SchedulePreferences,
  min: number,
  max: number,
  label: string,
  errors: string[],
  fallback: number
): number {
  const v = raw[key];
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    errors.push(`${label} must be a whole number from ${min} to ${max}.`);
    return fallback;
  }
  return v;
}

/** `current` supplies any field the request leaves out. */
export function validatePreferences(
  input: unknown,
  current: SchedulePreferences = DEFAULT_SCHEDULE_PREFERENCES
): Validated<SchedulePreferences> {
  if (!isObject(input)) return { ok: false, errors: ["Preferences must be a JSON object."] };
  const errors: string[] = [];
  const classMinutes = intField(input, "classMinutes", 15, 180, "Class duration", errors, current.classMinutes);
  const slotIntervalMinutes = intField(input, "slotIntervalMinutes", 5, 240, "Slot interval", errors, current.slotIntervalMinutes);
  const bufferMinutes = intField(input, "bufferMinutes", 0, 120, "Buffer", errors, current.bufferMinutes);
  const minNoticeMinutes = intField(input, "minNoticeMinutes", 0, 20_160, "Minimum notice", errors, current.minNoticeMinutes);
  const maxAdvanceDays = intField(input, "maxAdvanceDays", 1, 365, "Booking window", errors, current.maxAdvanceDays);

  let maxBookingsPerDay = current.maxBookingsPerDay;
  if (input.maxBookingsPerDay !== undefined) {
    const v = input.maxBookingsPerDay;
    if (v === null) maxBookingsPerDay = null;
    else if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 24) maxBookingsPerDay = v;
    else errors.push("Daily capacity must be a whole number from 1 to 24, or empty for no limit.");
  }
  return errors.length
    ? { ok: false, errors }
    : {
        ok: true,
        data: { classMinutes, slotIntervalMinutes, bufferMinutes, minNoticeMinutes, maxAdvanceDays, maxBookingsPerDay },
      };
}

export interface ExceptionInput {
  date: string;
  kind: ExceptionKind;
  startMinute: number | null;
  endMinute: number | null;
  reason: string | null;
  note: string | null;
}

/** A single exception. Times come in as "HH:MM" (startTime/endTime) or are absent for a whole-day block. */
export function validateException(input: unknown, today: string): Validated<ExceptionInput> {
  if (!isObject(input)) return { ok: false, errors: ["An exception must be a JSON object."] };
  const errors: string[] = [];

  if (!isDateKey(input.date)) errors.push("date must look like 2026-12-14.");
  else if (input.date < today) errors.push("You can't change a date that has already passed.");

  const kind = input.kind;
  if (kind !== "BLOCK" && kind !== "EXTRA" && kind !== "ONLY") errors.push("kind must be BLOCK, EXTRA or ONLY.");

  const hasStart = input.startTime !== undefined && input.startTime !== null;
  const hasEnd = input.endTime !== undefined && input.endTime !== null;
  let startMinute: number | null = null;
  let endMinute: number | null = null;
  if (hasStart || hasEnd) {
    startMinute = parseTime(input.startTime, false);
    endMinute = parseTime(input.endTime, true);
    if (startMinute === null || endMinute === null) errors.push("Times must look like 09:00.");
    else if (endMinute <= startMinute) errors.push("The end time must be after the start time.");
  } else if (kind === "EXTRA" || kind === "ONLY") {
    errors.push("Add a start and end time for the extra hours.");
  }

  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== "string" || !(EXCEPTION_REASONS as readonly string[]).includes(input.reason)) {
      errors.push("reason must be HOLIDAY, LEAVE or OTHER.");
    } else reason = input.reason;
  }
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string" || input.note.length > 200) errors.push("note must be at most 200 characters.");
    else note = input.note.trim() || null;
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    data: { date: input.date as string, kind: kind as ExceptionKind, startMinute, endMinute, reason, note },
  };
}

export function toDateException(e: ExceptionInput & { id?: string }): DateException {
  return { id: e.id, date: e.date, kind: e.kind, startMinute: e.startMinute, endMinute: e.endMinute, reason: e.reason, note: e.note };
}
