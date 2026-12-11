/**
 * What a teacher can change about their own schedule, and what we refuse to
 * change silently.
 *
 * Every write takes the teacher's calendar lock, so a schedule edit and a
 * student's booking are serialised: the edit sees every class booked so far,
 * and a booking made afterwards is judged against the new schedule.
 *
 * A change that would leave an already-booked class outside the teacher's
 * hours (a shorter week, a new holiday) is NEVER applied quietly. The service
 * returns the affected classes and applies the change only when the caller
 * passes `acknowledgeConflicts`. Even then nothing is cancelled: the classes
 * stay booked and the teacher resolves each one through the normal cancel
 * flow, which refunds the student.
 */
import { db } from "@repo/database";
import {
  DEFAULT_SCHEDULE_PREFERENCES,
  findScheduleConflicts,
  type DateException,
  type SchedulePreferences,
  type WeeklyInterval,
} from "./availability";
import { lockTeacherCalendar } from "./booking";
import { isUuid } from "./ids";
import {
  validateException,
  validatePreferences,
  validateTimeZone,
  validateWeeklySchedule,
  toDateException,
} from "./schedule-validation";
import { localDateKey, resolveTeacherTimeZone, sameTimeZone } from "./time-zone";

export class ScheduleValidationError extends Error {
  constructor(readonly errors: string[]) {
    super(errors[0] ?? "Invalid schedule.");
    this.name = "ScheduleValidationError";
  }
}

export interface ConflictingClass {
  sessionId: string;
  bookingId: string;
  startAt: string;
  endAt: string;
  studentName: string;
  status: string;
}

/** The change would strand booked classes and was not acknowledged. */
export class ScheduleConflictError extends Error {
  constructor(readonly conflicts: ConflictingClass[]) {
    super(
      conflicts.length === 1
        ? "1 booked class falls outside this schedule."
        : `${conflicts.length} booked classes fall outside this schedule.`
    );
    this.name = "ScheduleConflictError";
  }
}

/** Most one-off date changes a teacher may hold at once. */
export const MAX_FUTURE_EXCEPTIONS = 500;

export interface TeacherAvailabilityView {
  timeZone: string;
  /** False until the teacher has saved a zone; the page then asks them to confirm one. */
  timeZoneSaved: boolean;
  weekly: WeeklyInterval[];
  preferences: SchedulePreferences;
  exceptions: (DateException & { id: string })[];
}

function exceptionRow(e: {
  id: string;
  date: Date;
  kind: DateException["kind"];
  startMinute: number | null;
  endMinute: number | null;
  reason: string | null;
  note: string | null;
}): DateException & { id: string } {
  return { ...e, date: e.date.toISOString().slice(0, 10) };
}

export async function getTeacherAvailability(teacherId: string, now: Date = new Date()): Promise<TeacherAvailabilityView> {
  const profile = await db.teacherProfile.findUnique({
    where: { userId: teacherId },
    select: {
      timeZone: true,
      availability: { select: { dayOfWeek: true, startTime: true, endTime: true }, orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }] },
      schedulePreference: true,
    },
  });
  const timeZone = resolveTeacherTimeZone(profile?.timeZone);
  // From yesterday in the teacher's zone, so "today" is always included.
  const from = new Date(`${localDateKey(new Date(now.getTime() - 86_400_000), timeZone)}T00:00:00Z`);
  const exceptions = await db.availabilityException.findMany({
    where: { teacherId, date: { gte: from } },
    orderBy: [{ date: "asc" }, { startMinute: "asc" }],
    take: MAX_FUTURE_EXCEPTIONS,
  });
  const p = profile?.schedulePreference;
  return {
    timeZone,
    timeZoneSaved: Boolean(profile?.timeZone),
    weekly: profile?.availability ?? [],
    preferences: p
      ? {
          classMinutes: p.classMinutes,
          slotIntervalMinutes: p.slotIntervalMinutes,
          bufferMinutes: p.bufferMinutes,
          minNoticeMinutes: p.minNoticeMinutes,
          maxAdvanceDays: p.maxAdvanceDays,
          maxBookingsPerDay: p.maxBookingsPerDay,
        }
      : DEFAULT_SCHEDULE_PREFERENCES,
    exceptions: exceptions.map(exceptionRow),
  };
}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/** Booked classes that have not finished, with the student's name. */
async function upcomingClasses(tx: Tx, teacherId: string, now: Date) {
  const sessions = await tx.classSession.findMany({
    where: { booking: { teacherId }, status: { in: ["SCHEDULED", "ONGOING"] }, scheduledEnd: { gt: now } },
    select: {
      id: true,
      status: true,
      scheduledStart: true,
      scheduledEnd: true,
      booking: { select: { id: true, student: { select: { name: true } } } },
    },
    orderBy: { scheduledStart: "asc" },
    take: 1000,
  });
  return sessions.map((s) => ({
    id: s.id,
    start: s.scheduledStart,
    end: s.scheduledEnd,
    bookingId: s.booking.id,
    status: s.status,
    studentName: s.booking.student.name,
  }));
}

function toConflictViews(list: Awaited<ReturnType<typeof upcomingClasses>>): ConflictingClass[] {
  return list.map((c) => ({
    sessionId: c.id,
    bookingId: c.bookingId,
    startAt: c.start.toISOString(),
    endAt: c.end.toISOString(),
    studentName: c.studentName,
    status: c.status,
  }));
}

/** Classes the new schedule strands that the current one did not. */
function newlyStranded<T extends { id: string; start: Date; end: Date }>(
  classes: T[],
  before: { weekly: WeeklyInterval[]; exceptions: DateException[] },
  after: { weekly: WeeklyInterval[]; exceptions: DateException[] },
  timeZone: string
): T[] {
  const already = new Set(findScheduleConflicts(classes, before.weekly, before.exceptions, timeZone).map((c) => c.id));
  return findScheduleConflicts(classes, after.weekly, after.exceptions, timeZone).filter((c) => !already.has(c.id));
}

async function currentSchedule(tx: Tx, teacherId: string, now: Date) {
  const profile = await tx.teacherProfile.findUnique({
    where: { userId: teacherId },
    select: { timeZone: true, availability: { select: { dayOfWeek: true, startTime: true, endTime: true } } },
  });
  const timeZone = resolveTeacherTimeZone(profile?.timeZone);
  const from = new Date(`${localDateKey(new Date(now.getTime() - 86_400_000), timeZone)}T00:00:00Z`);
  const exceptions = (
    await tx.availabilityException.findMany({ where: { teacherId, date: { gte: from } }, take: MAX_FUTURE_EXCEPTIONS })
  ).map(exceptionRow);
  return { timeZone, weekly: profile?.availability ?? [], exceptions };
}

export async function saveWeeklyAvailability(
  input: { teacherId: string; weekly: unknown; timeZone?: unknown; acknowledgeConflicts?: boolean },
  now: Date = new Date()
): Promise<{ weekly: WeeklyInterval[]; timeZone: string; acknowledged: ConflictingClass[] }> {
  const parsed = validateWeeklySchedule(input.weekly);
  if (!parsed.ok) throw new ScheduleValidationError(parsed.errors);
  let newZone: string | undefined;
  if (input.timeZone !== undefined) {
    const z = validateTimeZone(input.timeZone);
    if (!z.ok) throw new ScheduleValidationError(z.errors);
    newZone = z.data;
  }

  return db.$transaction(
    async (tx) => {
      await lockTeacherCalendar(tx, input.teacherId);
      const current = await currentSchedule(tx, input.teacherId, now);
      const timeZone = newZone ?? current.timeZone;

      const classes = await upcomingClasses(tx, input.teacherId, now);
      // A new zone moves every hour of the week, so judge "before" in the old
      // zone and "after" in the new one.
      const stranded = (() => {
        const already = new Set(findScheduleConflicts(classes, current.weekly, current.exceptions, current.timeZone).map((c) => c.id));
        return findScheduleConflicts(classes, parsed.data, current.exceptions, timeZone).filter((c) => !already.has(c.id));
      })();
      if (stranded.length > 0 && !input.acknowledgeConflicts) {
        throw new ScheduleConflictError(toConflictViews(stranded));
      }

      if (newZone) await tx.teacherProfile.update({ where: { userId: input.teacherId }, data: { timeZone: newZone } });
      await tx.availabilitySlot.deleteMany({ where: { teacherId: input.teacherId } });
      if (parsed.data.length > 0) {
        await tx.availabilitySlot.createMany({ data: parsed.data.map((s) => ({ teacherId: input.teacherId, ...s })) });
      }
      return { weekly: parsed.data, timeZone, acknowledged: toConflictViews(stranded) };
    },
    { timeout: 15_000 }
  );
}

/**
 * Change only the zone. The weekly hours keep their wall-clock values, so every
 * open slot moves; booked classes keep their instants. Like any other schedule
 * change, one that would leave a booked class outside the hours needs the
 * teacher's acknowledgement.
 */
export async function saveTeacherTimeZone(
  input: { teacherId: string; timeZone: unknown; manual: boolean; acknowledgeConflicts?: boolean },
  now: Date = new Date()
): Promise<{ timeZone: string; acknowledged: ConflictingClass[] }> {
  const parsed = validateTimeZone(input.timeZone);
  if (!parsed.ok) throw new ScheduleValidationError(parsed.errors);
  const timeZone = parsed.data;

  return db.$transaction(
    async (tx) => {
      await lockTeacherCalendar(tx, input.teacherId);
      const current = await currentSchedule(tx, input.teacherId, now);
      let stranded: Awaited<ReturnType<typeof upcomingClasses>> = [];
      if (!sameTimeZone(current.timeZone, timeZone)) {
        const classes = await upcomingClasses(tx, input.teacherId, now);
        const already = new Set(findScheduleConflicts(classes, current.weekly, current.exceptions, current.timeZone).map((c) => c.id));
        stranded = findScheduleConflicts(classes, current.weekly, current.exceptions, timeZone).filter((c) => !already.has(c.id));
        // With no weekly hours there is nothing for a class to fall outside of.
        if (current.weekly.length === 0) stranded = [];
      }
      if (stranded.length > 0 && !input.acknowledgeConflicts) {
        throw new ScheduleConflictError(toConflictViews(stranded));
      }
      await tx.teacherProfile.update({
        where: { userId: input.teacherId },
        data: { timeZone, timeZoneIsManual: input.manual },
      });
      return { timeZone, acknowledged: toConflictViews(stranded) };
    },
    { timeout: 15_000 }
  );
}

export async function saveSchedulePreferences(teacherId: string, input: unknown): Promise<SchedulePreferences> {
  const existing = await db.teacherSchedulePreference.findUnique({ where: { teacherId } });
  const current: SchedulePreferences = existing
    ? {
        classMinutes: existing.classMinutes,
        slotIntervalMinutes: existing.slotIntervalMinutes,
        bufferMinutes: existing.bufferMinutes,
        minNoticeMinutes: existing.minNoticeMinutes,
        maxAdvanceDays: existing.maxAdvanceDays,
        maxBookingsPerDay: existing.maxBookingsPerDay,
      }
    : DEFAULT_SCHEDULE_PREFERENCES;
  const parsed = validatePreferences(input, current);
  if (!parsed.ok) throw new ScheduleValidationError(parsed.errors);
  const p = parsed.data;
  await db.teacherSchedulePreference.upsert({
    where: { teacherId },
    create: { teacherId, ...p },
    update: { ...p },
  });
  return p;
}

export async function addAvailabilityException(
  input: { teacherId: string; exception: unknown; acknowledgeConflicts?: boolean },
  now: Date = new Date()
): Promise<DateException & { id: string }> {
  const profile = await db.teacherProfile.findUnique({ where: { userId: input.teacherId }, select: { timeZone: true } });
  const timeZone = resolveTeacherTimeZone(profile?.timeZone);
  const parsed = validateException(input.exception, localDateKey(now, timeZone));
  if (!parsed.ok) throw new ScheduleValidationError(parsed.errors);
  const e = parsed.data;

  return db.$transaction(
    async (tx) => {
      await lockTeacherCalendar(tx, input.teacherId);
      const current = await currentSchedule(tx, input.teacherId, now);
      if (current.exceptions.length >= MAX_FUTURE_EXCEPTIONS) {
        throw new ScheduleValidationError(["You have too many date changes. Remove some past ones first."]);
      }
      const after = [...current.exceptions, toDateException(e)];
      const classes = await upcomingClasses(tx, input.teacherId, now);
      const stranded = newlyStranded(
        classes,
        { weekly: current.weekly, exceptions: current.exceptions },
        { weekly: current.weekly, exceptions: after },
        current.timeZone
      );
      if (stranded.length > 0 && !input.acknowledgeConflicts) {
        throw new ScheduleConflictError(toConflictViews(stranded));
      }
      const row = await tx.availabilityException.create({
        data: {
          teacherId: input.teacherId,
          date: new Date(`${e.date}T00:00:00Z`),
          kind: e.kind,
          startMinute: e.startMinute,
          endMinute: e.endMinute,
          reason: e.reason,
          note: e.note,
        },
      });
      return exceptionRow(row);
    },
    { timeout: 15_000 }
  );
}

/**
 * Remove a one-off date change. Lifting a BLOCK only adds time back, but
 * removing EXTRA or ONLY hours takes time away, so those are checked against
 * booked classes like any other reduction.
 */
export async function removeAvailabilityException(
  input: { teacherId: string; id: string; acknowledgeConflicts?: boolean },
  now: Date = new Date()
): Promise<boolean> {
  if (!isUuid(input.id)) return false;
  return db.$transaction(
    async (tx) => {
      await lockTeacherCalendar(tx, input.teacherId);
      // The teacher id is in the filter, so one teacher can never touch another's.
      const row = await tx.availabilityException.findFirst({ where: { id: input.id, teacherId: input.teacherId } });
      if (!row) return false;
      if (row.kind !== "BLOCK") {
        const current = await currentSchedule(tx, input.teacherId, now);
        const classes = await upcomingClasses(tx, input.teacherId, now);
        const stranded = newlyStranded(
          classes,
          { weekly: current.weekly, exceptions: current.exceptions },
          { weekly: current.weekly, exceptions: current.exceptions.filter((e) => e.id !== row.id) },
          current.timeZone
        );
        if (stranded.length > 0 && !input.acknowledgeConflicts) throw new ScheduleConflictError(toConflictViews(stranded));
      }
      await tx.availabilityException.delete({ where: { id: row.id } });
      return true;
    },
    { timeout: 15_000 }
  );
}
