/**
 * Showing instants to people. Every function names the zone it formats in, or
 * reads the viewer's zone set by the app shell, so no screen falls back to
 * "whatever the machine happens to be set to" by accident.
 */
import { FALLBACK_TIME_ZONE, detectTimeZone, isValidTimeZone, localDateKey, daysBetweenDateKeys, wallClock } from "./time-zone";

// ── The viewer's zone ──────────────────────────────────────────────────────

let chosenZone: string | undefined;

/** Called by the preferences provider in the browser. Pass undefined to go back to the browser's zone. */
export function setViewerTimeZone(zone: string | undefined): void {
  chosenZone = zone && isValidTimeZone(zone) ? zone : undefined;
}

/** The zone the signed-in person chose, else the browser's, else UTC. */
export function viewerTimeZone(): string {
  return chosenZone ?? detectTimeZone() ?? FALLBACK_TIME_ZONE;
}

// ── Formatting ─────────────────────────────────────────────────────────────

type Instant = Date | string | number;

const asDate = (value: Instant) => (value instanceof Date ? value : new Date(value));

/** `toLocaleString` pinned to a zone (the viewer's unless one is given). */
export function formatInZone(value: Instant, options: Intl.DateTimeFormatOptions, locale: string | string[] | undefined = "en-GB", timeZone: string = viewerTimeZone()): string {
  const instant = asDate(value);
  // What toLocaleString says for a bad date; Intl.format would throw and take the screen with it.
  if (Number.isNaN(instant.getTime())) return "Invalid Date";
  return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(instant);
}

/** "GMT+5:30", "GMT-4", "GMT": the offset in force at that moment. */
export function zoneOffsetLabel(timeZone: string, at: Instant = new Date()): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" })
    .formatToParts(asDate(at))
    .find((p) => p.type === "timeZoneName")?.value;
  // A zero offset is "GMT+0" on Node 22 and "GMT" on newer releases.
  return !part || part === "GMT+0" ? "GMT" : part;
}

/** Names the browser still reports under their old spelling. */
const MODERN_NAMES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
};

/** "Asia/Kolkata (GMT+5:30)". */
export function zoneTitle(timeZone: string, at: Instant = new Date()): string {
  return `${(MODERN_NAMES[timeZone] ?? timeZone).replace(/_/g, " ")} (${zoneOffsetLabel(timeZone, at)})`;
}

/**
 * A date and time that cannot be misread, for anything that leaves the screen
 * it was written for: "Mon, 14 Dec 2026, 7:30 pm, Asia/Kolkata (GMT+5:30)".
 */
export function formatDateTimeWithZone(value: Instant, timeZone: string, locale = "en-GB"): string {
  const when = formatInZone(
    value,
    { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true },
    locale,
    timeZone
  );
  return `${when}, ${zoneTitle(timeZone, value)}`;
}

/** Calendar days from `now` to `value` as seen in a zone: 0 today, 1 tomorrow. */
export function dayOffsetInZone(value: Instant, now: Instant, timeZone: string = viewerTimeZone()): number {
  return daysBetweenDateKeys(localDateKey(asDate(now), timeZone), localDateKey(asDate(value), timeZone));
}

/**
 * A Date whose LOCAL getters (getDate, getHours, …) read as the wall clock in
 * `timeZone`. For calendar grids that lay events out by those getters. It is
 * not a real instant: never send it to the server or subtract a real one from
 * it.
 */
export function zonedDate(value: Instant, timeZone: string = viewerTimeZone()): Date {
  const instant = asDate(value);
  if (Number.isNaN(instant.getTime())) return instant;
  const w = wallClock(instant, timeZone);
  return new Date(w.year, w.month - 1, w.day, Math.floor(w.minutes / 60), w.minutes % 60, instant.getUTCSeconds(), instant.getUTCMilliseconds());
}

/** Zones for a picker, always including `current` and UTC. */
export function listTimeZones(current?: string | null): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  const all = new Set<string>(["UTC", ...supported]);
  if (current && isValidTimeZone(current)) all.add(current);
  return [...all].sort();
}
