/**
 * Teacher schedule changes against a REAL Postgres: weekly hours, preferences,
 * one-off date changes, and the promise that a booked class is never silently
 * stranded. Same safety rules as slot-booking.db.test.ts: local ledger_*
 * database only, skipped unless BOOKING_TEST_DATABASE_URL is set.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.BOOKING_TEST_DATABASE_URL;

function assertSafeScratchDatabase() {
  const target = new URL(url!);
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname);
  const scratchName = target.pathname.replace(/^\//, "").startsWith("ledger_");
  if (!local || !scratchName || process.env.DATABASE_URL !== url) {
    throw new Error("Refusing to run: the schedule DB test only runs against a local database named ledger_* that DATABASE_URL also points at.");
  }
}

describe.skipIf(!url)("teacher schedule changes on a real database", () => {
  let db: typeof import("@repo/database").db;
  let credit: typeof import("@repo/database").credit;
  let svc: typeof import("./index");
  const teachers: string[] = [];
  const students: string[] = [];

  async function seedTeacher(timeZone = "UTC") {
    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@schedule.test`, role: "TEACHER" } });
    await db.teacherProfile.create({ data: { userId: id, name: "Teacher", experienceLevel: "EXPERIENCED", status: "APPROVED", timeZone } });
    await db.teacherRate.create({ data: { teacherId: id, type: "HOURLY", amount: 50_000, currency: "INR" } });
    teachers.push(id);
    return id;
  }
  async function seedStudent() {
    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@schedule.test`, role: "STUDENT" } });
    await db.studentProfile.create({ data: { userId: id, name: "Asha", languageToLearn: "French" } });
    await credit({ userId: id, amount: 5000, type: "BONUS", idempotencyKey: `seed:${id}` });
    students.push(id);
    return id;
  }

  const allDays = (start: string, end: string) => [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: start, endTime: end }));
  const dayOffset = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  /** Book a real class tomorrow at 10:00 UTC for this teacher. */
  async function bookTomorrowAtTen(teacherId: string) {
    await svc.saveWeeklyAvailability({ teacherId, weekly: allDays("09:00", "12:00") });
    await svc.saveSchedulePreferences(teacherId, { minNoticeMinutes: 0 });
    const rate = await db.teacherRate.findFirstOrThrow({ where: { teacherId } });
    const student = await seedStudent();
    const date = dayOffset(1);
    const slots = await svc.listBookableSlots({ teacherId, rateId: rate.id, studentTimeZone: "UTC" }, date);
    const ten = slots.slots.find((s) => s.startAt === `${date}T10:00:00.000Z`)!;
    const booked = await svc.bookClass({ studentId: student, teacherId, rateId: rate.id, slotStart: new Date(ten.startAt) });
    return { date, sessionId: booked.session.id, student };
  }

  beforeAll(async () => {
    assertSafeScratchDatabase();
    ({ db, credit } = await import("@repo/database"));
    svc = await import("./index");
  }, 60_000);

  afterAll(async () => {
    if (!url) return;
    await db.sessionBilling.deleteMany({ where: { teacherId: { in: teachers } } });
    await db.classSession.deleteMany({ where: { booking: { teacherId: { in: teachers } } } });
    await db.booking.deleteMany({ where: { teacherId: { in: teachers } } });
    await db.bookingScheduleEvent.deleteMany({ where: { teacherId: { in: teachers } } });
    await db.slotReservation.deleteMany({ where: { teacherId: { in: teachers } } });
    const everyone = [...teachers, ...students];
    await db.notification.deleteMany({ where: { userId: { in: everyone } } });
    await db.coinTransaction.deleteMany({ where: { userId: { in: everyone } } });
    await db.coinAccount.deleteMany({ where: { userId: { in: everyone } } });
    await db.user.deleteMany({ where: { id: { in: everyone } } });
    await db.$disconnect();
  });

  it("saves, replaces and reads back the weekly schedule with several intervals a day", async () => {
    const teacherId = await seedTeacher();
    await svc.saveWeeklyAvailability({
      teacherId,
      weekly: [
        { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" },
        { dayOfWeek: 1, startTime: "14:00", endTime: "18:00" },
        { dayOfWeek: 2, startTime: "10:00", endTime: "13:00" },
      ],
      timeZone: "Asia/Kolkata",
    });
    let view = await svc.getTeacherAvailability(teacherId);
    expect(view.timeZone).toBe("Asia/Kolkata");
    expect(view.timeZoneSaved).toBe(true);
    expect(view.weekly).toHaveLength(3);

    await svc.saveWeeklyAvailability({ teacherId, weekly: [{ dayOfWeek: 4, startTime: "09:00", endTime: "17:00" }] });
    view = await svc.getTeacherAvailability(teacherId);
    expect(view.weekly).toEqual([{ dayOfWeek: 4, startTime: "09:00", endTime: "17:00" }]);
    expect(view.timeZone).toBe("Asia/Kolkata"); // untouched when not sent

    await svc.saveWeeklyAvailability({ teacherId, weekly: [] }); // every day disabled
    expect((await svc.getTeacherAvailability(teacherId)).weekly).toEqual([]);
  });

  it("rejects overlapping, backwards and malformed intervals without saving anything", async () => {
    const teacherId = await seedTeacher();
    await svc.saveWeeklyAvailability({ teacherId, weekly: [{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }] });
    const bad = [
      [{ dayOfWeek: 1, startTime: "09:00", endTime: "11:00" }, { dayOfWeek: 1, startTime: "10:00", endTime: "12:00" }],
      [{ dayOfWeek: 1, startTime: "12:00", endTime: "09:00" }],
      [{ dayOfWeek: 9, startTime: "09:00", endTime: "10:00" }],
      [{ dayOfWeek: 1, startTime: "9am", endTime: "10:00" }],
      "nonsense",
    ];
    for (const weekly of bad) {
      await expect(svc.saveWeeklyAvailability({ teacherId, weekly })).rejects.toBeInstanceOf(svc.ScheduleValidationError);
    }
    expect((await svc.getTeacherAvailability(teacherId)).weekly).toEqual([{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }]);
    await expect(svc.saveWeeklyAvailability({ teacherId, weekly: [], timeZone: "Not/AZone" })).rejects.toBeInstanceOf(svc.ScheduleValidationError);
  });

  it("validates and stores scheduling preferences, keeping fields a request leaves out", async () => {
    const teacherId = await seedTeacher();
    const saved = await svc.saveSchedulePreferences(teacherId, { classMinutes: 45, bufferMinutes: 10, maxBookingsPerDay: 4 });
    expect(saved).toMatchObject({ classMinutes: 45, bufferMinutes: 10, maxBookingsPerDay: 4, slotIntervalMinutes: 60, maxAdvanceDays: 60 });
    expect((await svc.saveSchedulePreferences(teacherId, { maxBookingsPerDay: null })).maxBookingsPerDay).toBeNull();
    expect((await svc.getTeacherAvailability(teacherId)).preferences).toMatchObject({ classMinutes: 45, bufferMinutes: 10 });
    for (const bad of [{ classMinutes: 5 }, { classMinutes: 61.5 }, { bufferMinutes: -1 }, { maxAdvanceDays: 0 }, { maxBookingsPerDay: 99 }, "x"]) {
      await expect(svc.saveSchedulePreferences(teacherId, bad)).rejects.toBeInstanceOf(svc.ScheduleValidationError);
    }
  });

  it("adds, lists and removes one-off date changes, and only the owner can remove one", async () => {
    const teacherId = await seedTeacher();
    const other = await seedTeacher();
    const date = dayOffset(5);
    const added = await svc.addAvailabilityException({
      teacherId, exception: { date, kind: "BLOCK", reason: "HOLIDAY", note: "Diwali" },
    });
    await svc.addAvailabilityException({ teacherId, exception: { date, kind: "EXTRA", startTime: "18:00", endTime: "20:00" } });
    const list = (await svc.getTeacherAvailability(teacherId)).exceptions;
    expect(list.map((e) => e.kind).sort()).toEqual(["BLOCK", "EXTRA"]);
    expect(list.find((e) => e.kind === "BLOCK")).toMatchObject({ date, reason: "HOLIDAY", startMinute: null });

    expect(await svc.removeAvailabilityException({ teacherId: other, id: added.id })).toBe(false); // someone else's
    expect((await svc.getTeacherAvailability(teacherId)).exceptions).toHaveLength(2);
    expect(await svc.removeAvailabilityException({ teacherId, id: added.id })).toBe(true);
    expect(await svc.removeAvailabilityException({ teacherId, id: "not-a-uuid" })).toBe(false);
    expect((await svc.getTeacherAvailability(teacherId)).exceptions).toHaveLength(1);
  });

  it("rejects past dates, impossible dates and a whole-day EXTRA with no hours", async () => {
    const teacherId = await seedTeacher();
    for (const exception of [
      { date: dayOffset(-3), kind: "BLOCK" },
      { date: "2026-02-31", kind: "BLOCK" },
      { date: dayOffset(3), kind: "EXTRA" },
      { date: dayOffset(3), kind: "BLOCK", startTime: "12:00", endTime: "09:00" },
      { date: dayOffset(3), kind: "WHATEVER" },
    ]) {
      await expect(svc.addAvailabilityException({ teacherId, exception })).rejects.toBeInstanceOf(svc.ScheduleValidationError);
    }
  });

  it("warns instead of silently stranding a booked class when hours shrink, and keeps the class", async () => {
    const teacherId = await seedTeacher();
    const { sessionId } = await bookTomorrowAtTen(teacherId);

    const err = await svc
      .saveWeeklyAvailability({ teacherId, weekly: allDays("13:00", "17:00") })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(svc.ScheduleConflictError);
    const conflicts = (err as InstanceType<typeof svc.ScheduleConflictError>).conflicts;
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ sessionId, studentName: "Asha" });
    // Nothing changed: the old hours are still in force.
    expect((await svc.getTeacherAvailability(teacherId)).weekly[0]).toMatchObject({ startTime: "09:00", endTime: "12:00" });

    // Acknowledged: the new hours apply, the class is still booked.
    const saved = await svc.saveWeeklyAvailability({ teacherId, weekly: allDays("13:00", "17:00"), acknowledgeConflicts: true });
    expect(saved.acknowledged).toHaveLength(1);
    expect((await db.classSession.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("SCHEDULED");
    expect(await db.slotReservation.count({ where: { sessionId, status: "CONFIRMED" } })).toBe(1);
  });

  it("does not warn when a change leaves the booked class covered", async () => {
    const teacherId = await seedTeacher();
    await bookTomorrowAtTen(teacherId);
    await expect(svc.saveWeeklyAvailability({ teacherId, weekly: allDays("08:00", "13:00") })).resolves.toBeTruthy();
  });

  it("warns before a holiday lands on a booked day, then blocks the date once acknowledged", async () => {
    const teacherId = await seedTeacher();
    const { date, sessionId } = await bookTomorrowAtTen(teacherId);

    await expect(svc.addAvailabilityException({ teacherId, exception: { date, kind: "BLOCK", reason: "LEAVE" } })).rejects.toBeInstanceOf(svc.ScheduleConflictError);
    expect((await svc.getTeacherAvailability(teacherId)).exceptions).toHaveLength(0);

    // Blocking only the afternoon does not touch a 10:00 class.
    await svc.addAvailabilityException({ teacherId, exception: { date, kind: "BLOCK", startTime: "14:00", endTime: "16:00" } });
    await svc.addAvailabilityException({ teacherId, exception: { date, kind: "BLOCK", reason: "LEAVE" }, acknowledgeConflicts: true });
    expect((await db.classSession.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("SCHEDULED");

    // The day is now closed to everyone else.
    const rate = await db.teacherRate.findFirstOrThrow({ where: { teacherId } });
    const slots = await svc.listBookableSlots({ teacherId, rateId: rate.id, studentTimeZone: "UTC" }, date);
    expect(slots.slots).toEqual([]);
  });

  it("removing extra hours that hold a booking needs acknowledgement; lifting a block never does", async () => {
    const teacherId = await seedTeacher();
    await svc.saveWeeklyAvailability({ teacherId, weekly: [] });
    await svc.saveSchedulePreferences(teacherId, { minNoticeMinutes: 0 });
    const date = dayOffset(2);
    const extra = await svc.addAvailabilityException({ teacherId, exception: { date, kind: "EXTRA", startTime: "10:00", endTime: "12:00" } });
    const student = await seedStudent();
    const rate = await db.teacherRate.findFirstOrThrow({ where: { teacherId } });
    const slots = await svc.listBookableSlots({ teacherId, rateId: rate.id, studentTimeZone: "UTC" }, date);
    expect(slots.slots).toHaveLength(2);
    await svc.bookClass({ studentId: student, teacherId, rateId: rate.id, slotStart: new Date(slots.slots[0]!.startAt) });

    await expect(svc.removeAvailabilityException({ teacherId, id: extra.id })).rejects.toBeInstanceOf(svc.ScheduleConflictError);
    expect(await svc.removeAvailabilityException({ teacherId, id: extra.id, acknowledgeConflicts: true })).toBe(true);

    const block = await svc.addAvailabilityException({ teacherId, exception: { date: dayOffset(9), kind: "BLOCK" } });
    expect(await svc.removeAvailabilityException({ teacherId, id: block.id })).toBe(true);
  });

  it("a one-day ONLY change reshapes that date without touching the weekly schedule", async () => {
    const teacherId = await seedTeacher();
    await svc.saveWeeklyAvailability({ teacherId, weekly: allDays("09:00", "12:00") });
    await svc.saveSchedulePreferences(teacherId, { minNoticeMinutes: 0 });
    const date = dayOffset(3);
    await svc.addAvailabilityException({ teacherId, exception: { date, kind: "ONLY", startTime: "15:00", endTime: "17:00" } });
    const rate = await db.teacherRate.findFirstOrThrow({ where: { teacherId } });
    const special = await svc.listBookableSlots({ teacherId, rateId: rate.id, studentTimeZone: "UTC" }, date);
    expect(special.slots.map((s) => s.startAt.slice(11, 16))).toEqual(["15:00", "16:00"]);
    const normal = await svc.listBookableSlots({ teacherId, rateId: rate.id, studentTimeZone: "UTC" }, dayOffset(4));
    expect(normal.slots.map((s) => s.startAt.slice(11, 16))).toEqual(["09:00", "10:00", "11:00"]);
    expect((await svc.getTeacherAvailability(teacherId)).weekly).toHaveLength(7);
  });
});
