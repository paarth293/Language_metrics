/**
 * Loads what the availability engine needs, in ONE statement.
 *
 * The database is reached through a single pooled connection (about 230 ms a
 * round trip from a laptop, still several ms in production), so the teacher,
 * preferences, weekly intervals, exceptions, classes, holds and rates come back
 * as one JSON row rather than six queries. The same function serves the read
 * path (student calendar) and the write path (inside the booking transaction):
 * `client` is either the shared client or a transaction.
 */
import type { Tx } from "@repo/database";
import {
  DEFAULT_SCHEDULE_PREFERENCES,
  dateRangeToInstants,
  type AvailabilityInput,
  type BusyInterval,
  type DateException,
  type SchedulePreferences,
  type WeeklyInterval,
} from "./availability";
import { DEMO_CLASS_MINUTES } from "./demo";
import { addDaysToDateKey, resolveTeacherTimeZone } from "./time-zone";

type Client = Pick<Tx, "$queryRaw">;

export interface LoadedRate {
  id: string;
  type: "HOURLY" | "COURSE";
  amount: number;
  currency: string;
}

export interface LoadedBusy extends BusyInterval {
  id: string;
  /** Session id for a class, reservation id for a hold. */
  studentId: string | null;
}

export interface LoadedAvailability {
  teacherFound: boolean;
  status: string | null;
  name: string | null;
  timeZone: string;
  preferences: SchedulePreferences;
  weekly: WeeklyInterval[];
  exceptions: DateException[];
  busy: LoadedBusy[];
  rates: LoadedRate[];
}

export interface LoadOptions {
  /** Teacher-local dates (inclusive) the caller will ask slots for. */
  fromDate: string;
  toDate: string;
  now: Date;
  /** Leave this class out of "busy" (the one being rescheduled). */
  excludeSessionId?: string;
  /** Leave this hold out of "busy" (the student's own, being confirmed). */
  excludeReservationId?: string;
}

interface Row {
  teacher: { status: string; name: string; timeZone: string | null } | null;
  prefs: Partial<SchedulePreferences> | null;
  weekly: WeeklyInterval[];
  exceptions: { id: string; date: string; kind: DateException["kind"]; startMinute: number | null; endMinute: number | null; reason: string | null; note: string | null }[];
  sessions: { id: string; start: string; end: string; studentId: string }[];
  holds: { id: string; start: string; end: string; studentId: string }[];
  rates: LoadedRate[];
}

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export async function loadAvailability(
  client: Client,
  teacherId: string,
  opts: LoadOptions
): Promise<LoadedAvailability> {
  // Busy time is fetched a day either side of the range so a class that starts
  // late the evening before (in the teacher's zone) and a buffer that spills
  // across midnight are both seen. A zone is needed to turn dates into
  // instants, so pad generously in UTC instead and let the engine filter.
  const fromInstant = new Date(dateRangeToInstants(opts.fromDate, opts.toDate, "UTC").from.getTime() - 2 * 86_400_000);
  const toInstant = new Date(dateRangeToInstants(opts.fromDate, opts.toDate, "UTC").to.getTime() + 2 * 86_400_000);
  const exFrom = addDaysToDateKey(opts.fromDate, -1);
  const exTo = addDaysToDateKey(opts.toDate, 1);
  const excludeSession = opts.excludeSessionId ?? NIL_UUID;
  const excludeReservation = opts.excludeReservationId ?? NIL_UUID;

  const [row] = await client.$queryRaw<Row[]>`
    SELECT
      (SELECT json_build_object('status', "status", 'name', "name", 'timeZone', "timeZone")
         FROM "TeacherProfile" WHERE "userId" = ${teacherId}::uuid) AS teacher,
      (SELECT json_build_object(
                'classMinutes', "classMinutes", 'slotIntervalMinutes', "slotIntervalMinutes",
                'bufferMinutes', "bufferMinutes", 'minNoticeMinutes', "minNoticeMinutes",
                'maxAdvanceDays', "maxAdvanceDays", 'maxBookingsPerDay', "maxBookingsPerDay")
         FROM "TeacherSchedulePreference" WHERE "teacherId" = ${teacherId}::uuid) AS prefs,
      (SELECT COALESCE(json_agg(json_build_object('dayOfWeek', "dayOfWeek", 'startTime', "startTime", 'endTime', "endTime")), '[]'::json)
         FROM "AvailabilitySlot" WHERE "teacherId" = ${teacherId}::uuid) AS weekly,
      (SELECT COALESCE(json_agg(json_build_object(
                'id', "id", 'date', to_char("date", 'YYYY-MM-DD'), 'kind', "kind",
                'startMinute', "startMinute", 'endMinute', "endMinute", 'reason', "reason", 'note', "note")), '[]'::json)
         FROM "AvailabilityException"
        WHERE "teacherId" = ${teacherId}::uuid
          AND "date" BETWEEN ${exFrom}::date AND ${exTo}::date) AS exceptions,
      (SELECT COALESCE(json_agg(json_build_object(
                'id', s."id", 'studentId', b."studentId",
                'start', s."scheduledStart" AT TIME ZONE 'UTC', 'end', s."scheduledEnd" AT TIME ZONE 'UTC')), '[]'::json)
         FROM "ClassSession" s JOIN "Booking" b ON b."id" = s."bookingId"
        WHERE b."teacherId" = ${teacherId}::uuid
          AND s."status" NOT IN ('CANCELLED', 'COMPLETED')
          AND s."id" <> ${excludeSession}::uuid
          AND s."scheduledStart" < (${toInstant}::timestamptz AT TIME ZONE 'UTC')
          AND s."scheduledEnd" > (${fromInstant}::timestamptz AT TIME ZONE 'UTC')) AS sessions,
      (SELECT COALESCE(json_agg(json_build_object(
                'id', r."id", 'studentId', r."studentId",
                'start', r."startAt" AT TIME ZONE 'UTC', 'end', r."endAt" AT TIME ZONE 'UTC')), '[]'::json)
         FROM "SlotReservation" r
        WHERE r."teacherId" = ${teacherId}::uuid
          AND r."status" = 'HELD'
          AND r."expiresAt" > (${opts.now}::timestamptz AT TIME ZONE 'UTC')
          AND r."id" <> ${excludeReservation}::uuid
          AND r."startAt" < (${toInstant}::timestamptz AT TIME ZONE 'UTC')
          AND r."endAt" > (${fromInstant}::timestamptz AT TIME ZONE 'UTC')) AS holds,
      (SELECT COALESCE(json_agg(json_build_object('id', "id", 'type', "type", 'amount', "amount", 'currency', "currency")), '[]'::json)
         FROM "TeacherRate" WHERE "teacherId" = ${teacherId}::uuid) AS rates
  `;

  const prefs = { ...DEFAULT_SCHEDULE_PREFERENCES, ...stripNulls(row?.prefs ?? {}) };
  // maxBookingsPerDay is legitimately null ("no cap"), so it is read directly.
  prefs.maxBookingsPerDay = row?.prefs ? (row.prefs.maxBookingsPerDay ?? null) : DEFAULT_SCHEDULE_PREFERENCES.maxBookingsPerDay;

  const toBusy = (list: Row["sessions"], kind: BusyInterval["kind"]): LoadedBusy[] =>
    list.map((x) => ({ id: x.id, studentId: x.studentId, kind, start: new Date(x.start), end: new Date(x.end) }));

  return {
    teacherFound: row?.teacher != null,
    status: row?.teacher?.status ?? null,
    name: row?.teacher?.name ?? null,
    timeZone: resolveTeacherTimeZone(row?.teacher?.timeZone),
    preferences: prefs,
    weekly: row?.weekly ?? [],
    exceptions: (row?.exceptions ?? []).map((e) => ({ ...e })),
    busy: [...toBusy(row?.sessions ?? [], "CLASS"), ...toBusy(row?.holds ?? [], "HOLD")],
    rates: row?.rates ?? [],
  };
}

function stripNulls<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as Partial<T>;
}

/** Engine input from a loaded row. */
export function toEngineInput(loaded: LoadedAvailability, now: Date): AvailabilityInput {
  return {
    now,
    timeZone: loaded.timeZone,
    weekly: loaded.weekly,
    exceptions: loaded.exceptions,
    busy: loaded.busy,
    preferences: loaded.preferences,
  };
}

/** Length of a class of this kind under this teacher's preferences. */
export function classMinutesFor(isDemo: boolean, prefs: SchedulePreferences): number {
  return isDemo ? DEMO_CLASS_MINUTES : prefs.classMinutes;
}

