/**
 * Pure helpers for the booking calendar. No React, no network.
 *
 * Dates are "calendar date keys" (YYYY-MM-DD) in the STUDENT's time zone. A key
 * is never turned into a local Date (that shifts it by the browser's offset);
 * month maths and weekday names use UTC on the key's own year/month/day.
 */

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function dateKey(year: number, month1: number, day: number): string {
  return `${year}-${pad2(month1)}-${pad2(day)}`;
}

export function parseKey(key: string): { year: number; month: number; day: number } {
  const [y, m, d] = key.split("-").map(Number);
  return { year: y!, month: m!, day: d! };
}

export function addDays(key: string, days: number): string {
  const { year, month, day } = parseKey(key);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** The calendar date `instant` falls on in `timeZone`. */
export function dateKeyInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export interface MonthCell {
  key: string;
  day: number;
  inMonth: boolean;
}

/** Weeks (Monday first) covering a month, padded with neighbouring days. */
export function monthGrid(year: number, month1: number): MonthCell[][] {
  const first = new Date(Date.UTC(year, month1 - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
  const start = addDays(dateKey(year, month1, 1), -lead);
  const daysInMonth = new Date(Date.UTC(year, month1, 0)).getUTCDate();
  const weekCount = Math.ceil((lead + daysInMonth) / 7);
  const weeks: MonthCell[][] = [];
  for (let w = 0; w < weekCount; w++) {
    const row: MonthCell[] = [];
    for (let d = 0; d < 7; d++) {
      const key = addDays(start, w * 7 + d);
      const p = parseKey(key);
      row.push({ key, day: p.day, inMonth: p.year === year && p.month === month1 });
    }
    weeks.push(row);
  }
  return weeks;
}

export function addMonths(year: number, month1: number, delta: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month1 - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function monthTitle(year: number, month1: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month1 - 1, 1)));
}

/** "Monday, 14 December" for a date key. */
export function longDate(key: string, locale?: string): string {
  const { year, month, day } = parseKey(key);
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function weekdayInitials(locale?: string): string[] {
  // 2026-12-07 is a Monday.
  return Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 11, 7 + i)))
  );
}

export function formatTime(iso: string, timeZone: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(iso));
}

export function formatTimeRange(startIso: string, endIso: string, timeZone: string, locale?: string): string {
  return `${formatTime(startIso, timeZone, locale)} – ${formatTime(endIso, timeZone, locale)}`;
}

/** "Asia/Calcutta (GMT+5:30)" — the zone name plus its offset at `at`. */
export function zoneLabel(timeZone: string, at: Date = new Date(), locale = "en"): string {
  const abbr = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
  return abbr ? `${timeZone.replace(/_/g, " ")} (${abbr})` : timeZone.replace(/_/g, " ");
}

/** mm:ss until `expiresAt`, never negative. */
export function countdown(expiresAtMs: number, nowMs: number): { text: string; seconds: number } {
  const seconds = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  return { text: `${Math.floor(seconds / 60)}:${pad2(seconds % 60)}`, seconds };
}

export function newIdempotencyKey(): string {
  const c = typeof globalThis !== "undefined" ? (globalThis as { crypto?: Crypto }).crypto : undefined;
  if (c?.randomUUID) return `bk-${c.randomUUID()}`;
  return `bk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
