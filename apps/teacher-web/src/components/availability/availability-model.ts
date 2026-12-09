/**
 * Pure helpers for the availability page: draft editing, validation that
 * mirrors the server's rules (the server still has the final say), and the
 * per-day state shown on the calendar.
 *
 * What a date's open hours ARE is never recomputed here: `windowsForDate` is
 * the same function the booking engine uses, so the calendar cannot show a
 * day as open that students can't book.
 */
import {
  isDateBlocked,
  windowsForDate,
  type DateException,
  type WeeklyInterval,
} from "@repo/live-classes/availability";
import { localDateKey } from "@repo/live-classes/time-zone";

export type { DateException, WeeklyInterval };

export const MAX_INTERVALS_PER_DAY = 8;
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Monday-first, as dates are shown everywhere else. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const toMinutes = (t: string): number => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export const toHHMM = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "9:00 AM" from minutes after midnight. */
export function clock12(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// ── Weekly hours ─────────────────────────────────────────────────────────

export interface DraftInterval {
  /** Stable key for React, not sent to the server. */
  uid: number;
  startTime: string;
  endTime: string;
}
export type WeekDraft = Record<number, DraftInterval[]>;

let uidCounter = 1;
export const newInterval = (startTime = "09:00", endTime = "12:00"): DraftInterval => ({ uid: uidCounter++, startTime, endTime });

export function draftFromWeekly(weekly: WeeklyInterval[]): WeekDraft {
  const draft: WeekDraft = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (const w of weekly) draft[w.dayOfWeek]?.push(newInterval(w.startTime, w.endTime));
  for (const list of Object.values(draft)) list.sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  return draft;
}

export function weeklyFromDraft(draft: WeekDraft): WeeklyInterval[] {
  const out: WeeklyInterval[] = [];
  for (const day of WEEK_ORDER) {
    for (const i of [...(draft[day] ?? [])].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime))) {
      out.push({ dayOfWeek: day, startTime: i.startTime, endTime: i.endTime });
    }
  }
  return out;
}

/** An error for one day's intervals, or null when they are fine. */
export function dayProblem(intervals: DraftInterval[]): string | null {
  if (intervals.length > MAX_INTERVALS_PER_DAY) return `At most ${MAX_INTERVALS_PER_DAY} time ranges a day.`;
  const sorted = [...intervals].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  for (const i of sorted) {
    if (!/^\d{2}:\d{2}$/.test(i.startTime) || !/^\d{2}:\d{2}$/.test(i.endTime)) return "Enter a start and an end time.";
    if (toMinutes(i.endTime) <= toMinutes(i.startTime)) return "End time must be after the start time.";
  }
  for (let k = 1; k < sorted.length; k++) {
    if (toMinutes(sorted[k]!.startTime) < toMinutes(sorted[k - 1]!.endTime)) return "These time ranges overlap.";
  }
  return null;
}

export function weekProblems(draft: WeekDraft): Record<number, string> {
  const out: Record<number, string> = {};
  for (const day of WEEK_ORDER) {
    const problem = dayProblem(draft[day] ?? []);
    if (problem) out[day] = problem;
  }
  return out;
}

export const weekSignature = (weekly: WeeklyInterval[]): string =>
  weekly
    .map((w) => `${w.dayOfWeek}-${w.startTime}-${w.endTime}`)
    .sort()
    .join("|");

export function weeklyMinutes(weekly: WeeklyInterval[]): number {
  return weekly.reduce((n, w) => n + Math.max(0, toMinutes(w.endTime) - toMinutes(w.startTime)), 0);
}

// ── Calendar ─────────────────────────────────────────────────────────────

export interface CalendarSession {
  id: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  booking: { id: string; status: string; type: string };
  student: { userId: string; name: string };
}
export interface CalendarHold {
  id: string;
  startAt: string;
  endAt: string;
}

export interface DayState {
  dateKey: string;
  windows: { start: number; end: number }[];
  blocked: boolean;
  hasException: boolean;
  booked: CalendarSession[];
  holds: CalendarHold[];
}

const LIVE_STATUSES = new Set(["SCHEDULED", "ONGOING", "COMPLETED"]);

/** Everything the calendar shows for one teacher-local date. */
export function dayState(
  dateKey: string,
  weekly: WeeklyInterval[],
  exceptions: DateException[],
  sessions: CalendarSession[],
  holds: CalendarHold[],
  timeZone: string
): DayState {
  return {
    dateKey,
    windows: windowsForDate(dateKey, weekly, exceptions),
    blocked: isDateBlocked(dateKey, exceptions),
    hasException: exceptions.some((e) => e.date === dateKey),
    booked: sessions
      .filter((s) => LIVE_STATUSES.has(s.status) && s.booking.status !== "CANCELLED" && localDateKey(new Date(s.scheduledStart), timeZone) === dateKey)
      .sort((a, b) => Date.parse(a.scheduledStart) - Date.parse(b.scheduledStart)),
    holds: holds.filter((h) => localDateKey(new Date(h.startAt), timeZone) === dateKey),
  };
}

export type DayTone = "blocked" | "booked" | "open" | "off";
export function dayTone(s: DayState): DayTone {
  if (s.blocked) return "blocked";
  if (s.booked.length > 0 || s.holds.length > 0) return "booked";
  return s.windows.length > 0 ? "open" : "off";
}

// ── Server calls ─────────────────────────────────────────────────────────

export interface ConflictView {
  sessionId: string;
  bookingId: string;
  startAt: string;
  endAt: string;
  studentName: string;
  status: string;
}

export type SaveOutcome<T = unknown> =
  | { kind: "ok"; data: T }
  | { kind: "conflict"; conflicts: ConflictView[]; message: string }
  | { kind: "error"; message: string };

/** Reads a response into a SaveOutcome; a 409 SCHEDULE_CONFLICT carries the stranded classes. */
export async function outcomeOf<T>(res: Response, fallback: string): Promise<SaveOutcome<T>> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return { kind: "ok", data: body as T };
  if (res.status === 409 && body.code === "SCHEDULE_CONFLICT" && Array.isArray(body.conflicts)) {
    return { kind: "conflict", conflicts: body.conflicts as ConflictView[], message: String(body.error ?? "") };
  }
  const errors = Array.isArray(body.errors) ? (body.errors as string[]) : null;
  return { kind: "error", message: errors?.join(" ") || (typeof body.error === "string" ? body.error : null) || fallback };
}
