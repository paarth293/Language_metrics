/**
 * Slot booking against a REAL Postgres: the exclusion constraint, the
 * calendar lock, the cancel trigger and genuinely concurrent requests, none of
 * which a mock can prove.
 *
 * Skipped unless BOOKING_TEST_DATABASE_URL is set, and even then it refuses to
 * run against anything but a local database named `ledger_*` that DATABASE_URL
 * also points at, so it can never touch production.
 *
 *   createdb ledger_booking   (on a throwaway local cluster)
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:54330/ledger_booking \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:54330/ledger_booking \
 *     npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
 *   BOOKING_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:54330/ledger_booking \
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:54330/ledger_booking \
 *     npx vitest run src/slot-booking.db.test.ts
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.BOOKING_TEST_DATABASE_URL;

function assertSafeScratchDatabase() {
  const target = new URL(url!);
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname);
  const scratchName = target.pathname.replace(/^\//, "").startsWith("ledger_");
  if (!local || !scratchName || process.env.DATABASE_URL !== url) {
    throw new Error("Refusing to run: the booking DB test only runs against a local database named ledger_* that DATABASE_URL also points at.");
  }
}

describe.skipIf(!url)("slot booking on a real database", () => {
  let db: typeof import("@repo/database").db;
  let credit: typeof import("@repo/database").credit;
  let getCoinBalance: typeof import("@repo/database").getCoinBalance;
  let svc: typeof import("./index");

  const created: { teachers: string[]; students: string[] } = { teachers: [], students: [] };

  async function seedTeacher(opts: { timeZone?: string; prefs?: Record<string, unknown>; weekly?: "all" | "none"; rateCoins?: number } = {}) {
    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@booking.test`, role: "TEACHER" } });
    await db.teacherProfile.create({
      data: { userId: id, name: "Teacher Test", experienceLevel: "EXPERIENCED", status: "APPROVED", timeZone: opts.timeZone ?? "UTC" },
    });
    if (opts.weekly !== "none") {
      await db.availabilitySlot.createMany({
        data: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ teacherId: id, dayOfWeek: d, startTime: "00:00", endTime: "24:00" })),
      });
    }
    await db.teacherSchedulePreference.create({
      data: { teacherId: id, classMinutes: 60, slotIntervalMinutes: 60, bufferMinutes: 0, minNoticeMinutes: 0, maxAdvanceDays: 30, ...opts.prefs },
    });
    const rate = await db.teacherRate.create({
      data: { teacherId: id, type: "HOURLY", amount: (opts.rateCoins ?? 500) * 100, currency: "INR" },
    });
    created.teachers.push(id);
    return { teacherId: id, rateId: rate.id };
  }

  async function seedStudent(coins = 5000) {
    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@booking.test`, role: "STUDENT" } });
    await db.studentProfile.create({ data: { userId: id, name: "Student Test", languageToLearn: "French" } });
    if (coins > 0) await credit({ userId: id, amount: coins, type: "BONUS", idempotencyKey: `seed:${id}` });
    created.students.push(id);
    return id;
  }

  const key = () => `key-${randomUUID()}`;
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  /** The slots a student would see tomorrow for this teacher/rate. */
  async function slotsFor(teacherId: string, rateId: string | null, date = tomorrow(), tz = "UTC") {
    return svc.listBookableSlots({ teacherId, rateId, studentTimeZone: tz }, date);
  }

  const reserve = (studentId: string, teacherId: string, rateId: string | null, slotStart: string, idempotencyKey = key()) =>
    svc.reserveSlot({ studentId, teacherId, rateId, slotStart: new Date(slotStart), studentTimeZone: "UTC", idempotencyKey });

  const outcome = <T,>(p: Promise<T>) =>
    p.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error })
    );

  beforeAll(async () => {
    assertSafeScratchDatabase();
    ({ db, credit, getCoinBalance } = await import("@repo/database"));
    svc = await import("./index");
  }, 60_000); // the service barrel pulls in the PDF and S3 libraries

  afterAll(async () => {
    if (!url) return;
    await db.sessionBilling.deleteMany({ where: { teacherId: { in: created.teachers } } });
    await db.classSession.deleteMany({ where: { booking: { teacherId: { in: created.teachers } } } });
    await db.booking.deleteMany({ where: { teacherId: { in: created.teachers } } });
    await db.bookingScheduleEvent.deleteMany({ where: { teacherId: { in: created.teachers } } });
    await db.slotReservation.deleteMany({ where: { teacherId: { in: created.teachers } } });
    const everyone = [...created.teachers, ...created.students];
    await db.notification.deleteMany({ where: { userId: { in: everyone } } });
    await db.coinTransaction.deleteMany({ where: { userId: { in: everyone } } });
    await db.coinAccount.deleteMany({ where: { userId: { in: everyone } } });
    await db.user.deleteMany({ where: { id: { in: everyone } } });
    await db.$disconnect();
  });

  it("applies the migration: the exclusion constraint and the cancel trigger exist", async () => {
    const rows = await db.$queryRaw<{ conname: string }[]>`SELECT conname FROM pg_constraint WHERE conname = 'SlotReservation_no_overlap'`;
    expect(rows).toHaveLength(1);
    const trig = await db.$queryRaw<{ tgname: string }[]>`SELECT tgname FROM pg_trigger WHERE tgname = 'ClassSession_release_slot_reservation'`;
    expect(trig).toHaveLength(1);
  });

  describe("what the student sees", () => {
    it("offers dates and slots generated from the teacher's schedule, priced for the class length", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const dates = await svc.listBookableDates({ teacherId, rateId, studentTimeZone: "UTC" }, tomorrow(), tomorrow());
      expect(dates.dates).toEqual([{ date: tomorrow(), slots: 24 }]);
      expect(dates.durationMinutes).toBe(60);
      expect(dates.coins).toBe(500);
      const demo = await slotsFor(teacherId, null);
      expect(demo.durationMinutes).toBe(45);
      expect(demo.coins).toBe(29);
      // 45-minute demos still sit on the teacher's hourly grid.
      expect(demo.slots).toHaveLength(24);
    });

    it("shows no dates for a teacher with no availability", async () => {
      const { teacherId, rateId } = await seedTeacher({ weekly: "none" });
      const res = await svc.listBookableDates({ teacherId, rateId, studentTimeZone: "UTC" }, tomorrow(), tomorrow());
      expect(res.dates).toEqual([]);
    });

    it("buckets slots by the student's own calendar date", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const auckland = await svc.listBookableDates({ teacherId, rateId, studentTimeZone: "Pacific/Auckland" }, tomorrow(), tomorrow());
      const total = auckland.dates.reduce((n, d) => n + d.slots, 0);
      expect(total).toBeGreaterThan(0);
      expect(total).toBeLessThanOrEqual(24);
    });

    it("refuses a malformed time zone, rate and teacher", async () => {
      const { teacherId } = await seedTeacher();
      await expect(svc.listBookableSlots({ teacherId, rateId: null, studentTimeZone: "Mars/Base" }, tomorrow())).rejects.toMatchObject({ code: "INVALID_SLOT" });
      await expect(svc.listBookableSlots({ teacherId, rateId: "nope", studentTimeZone: "UTC" }, tomorrow())).rejects.toMatchObject({ code: "INVALID_RATE" });
      await expect(svc.listBookableSlots({ teacherId: "x", rateId: null, studentTimeZone: "UTC" }, tomorrow())).rejects.toMatchObject({ code: "TEACHER_NOT_AVAILABLE" });
    });
  });

  describe("reservation", () => {
    it("holds a slot so another student no longer sees it, and refuses their request with the agreed message", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[10]!;

      const held = await reserve(a, teacherId, rateId, slot.startAt);
      expect(held.status).toBe("HELD");
      expect(held.coins).toBe(500);
      expect(new Date(held.expiresAt).getTime()).toBeGreaterThan(Date.now());

      const after = await slotsFor(teacherId, rateId);
      expect(after.slots.map((s) => s.startAt)).not.toContain(slot.startAt);

      const err = await reserve(b, teacherId, rateId, slot.startAt).catch((e) => e);
      expect(err).toMatchObject({ code: "SLOT_TAKEN", httpStatus: 409, message: "This slot is no longer available. Please select another time." });
    });

    it("lets exactly ONE of many simultaneous students reserve the same slot", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const students = await Promise.all(Array.from({ length: 8 }, () => seedStudent()));
      const slot = (await slotsFor(teacherId, rateId)).slots[5]!;

      const results = await Promise.all(students.map((s) => outcome(reserve(s, teacherId, rateId, slot.startAt))));
      const wins = results.filter((r) => r.ok);
      const losses = results.filter((r) => !r.ok);
      expect(wins).toHaveLength(1);
      expect(losses).toHaveLength(7);
      for (const l of losses) expect((l as { error: { code: string } }).error.code).toBe("SLOT_TAKEN");
      expect(await db.slotReservation.count({ where: { teacherId, status: "HELD" } })).toBe(1);
    });

    it("blocks an OVERLAPPING slot from a different class type, not just the identical one", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const hour = (await slotsFor(teacherId, rateId)).slots[8]!;
      await reserve(a, teacherId, rateId, hour.startAt);
      // A 45-minute demo starting at the same instant overlaps it.
      const err = await reserve(b, teacherId, null, hour.startAt).catch((e) => e);
      expect(err).toMatchObject({ code: "SLOT_TAKEN" });
    });

    it("is idempotent: the same key returns the same reservation and creates no second row", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[3]!;
      const k = key();
      const results = await Promise.all([1, 2, 3, 4].map(() => reserve(a, teacherId, rateId, slot.startAt, k)));
      expect(new Set(results.map((r) => r.id)).size).toBe(1);
      expect(await db.slotReservation.count({ where: { teacherId, studentId: a } })).toBe(1);
      const other = (await slotsFor(teacherId, rateId)).slots[4]!;
      await expect(reserve(a, teacherId, rateId, other.startAt, k)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    });

    it("swaps a student's hold with the same teacher instead of stacking holds", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const s = (await slotsFor(teacherId, rateId)).slots;
      const first = await reserve(a, teacherId, rateId, s[1]!.startAt);
      await reserve(a, teacherId, rateId, s[2]!.startAt);
      expect((await svc.getReservation(a, first.id)).status).toBe("RELEASED");
      expect(await db.slotReservation.count({ where: { studentId: a, status: "HELD" } })).toBe(1);
      expect((await slotsFor(teacherId, rateId)).slots.map((x) => x.startAt)).toContain(s[1]!.startAt);
    });

    it("rejects past times and off-grid starts on the server", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      await expect(reserve(a, teacherId, rateId, new Date(Date.now() - 3_600_000).toISOString())).rejects.toMatchObject({ code: "INVALID_SLOT" });
      const slot = (await slotsFor(teacherId, rateId)).slots[6]!;
      const offGrid = new Date(new Date(slot.startAt).getTime() + 17 * 60_000).toISOString();
      await expect(reserve(a, teacherId, rateId, offGrid)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    });

    it("cannot be read, confirmed or released by another student", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[7]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);
      await expect(svc.getReservation(b, held.id)).rejects.toMatchObject({ code: "RESERVATION_NOT_FOUND" });
      await expect(svc.confirmReservation({ studentId: b, reservationId: held.id })).rejects.toMatchObject({ code: "RESERVATION_NOT_FOUND" });
      await expect(svc.releaseReservation({ studentId: b, reservationId: held.id })).rejects.toMatchObject({ code: "RESERVATION_NOT_FOUND" });
    });

    it("releases a hold on request and the slot comes straight back", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[9]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);
      expect(await svc.releaseReservation({ studentId: a, reservationId: held.id })).toEqual({ released: true });
      expect(await svc.releaseReservation({ studentId: a, reservationId: held.id })).toEqual({ released: false });
      expect((await slotsFor(teacherId, rateId)).slots.map((x) => x.startAt)).toContain(slot.startAt);
    });

    it("an expired hold frees the slot for others and cannot be confirmed", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[11]!;
      // Made eleven minutes ago: the ten-minute hold has already lapsed.
      const stale = await svc.reserveSlot(
        { studentId: a, teacherId, rateId, slotStart: new Date(slot.startAt), studentTimeZone: "UTC", idempotencyKey: key() },
        new Date(Date.now() - 11 * 60_000)
      );
      expect(stale.status).toBe("HELD");
      expect((await slotsFor(teacherId, rateId)).slots.map((x) => x.startAt)).toContain(slot.startAt);
      await expect(svc.confirmReservation({ studentId: a, reservationId: stale.id })).rejects.toMatchObject({ code: "RESERVATION_EXPIRED" });
      // Student B takes it; A's lapsed row is marked EXPIRED, not left blocking.
      await reserve(b, teacherId, rateId, slot.startAt);
      expect((await db.slotReservation.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe("EXPIRED");
    });

    it("the sweep expires lapsed holds", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[12]!;
      const stale = await svc.reserveSlot(
        { studentId: a, teacherId, rateId, slotStart: new Date(slot.startAt), studentTimeZone: "UTC", idempotencyKey: key() },
        new Date(Date.now() - 11 * 60_000)
      );
      expect(await svc.sweepLapsedReservations()).toBeGreaterThanOrEqual(1);
      expect((await db.slotReservation.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe("EXPIRED");
    });
  });

  describe("payment and confirmation", () => {
    it("confirming holds the coins, books the class and marks the slot taken for everyone", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent(2000);
      const b = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[13]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);

      const res = await svc.confirmReservation({ studentId: a, reservationId: held.id });
      expect(res.replayed).toBe(false);
      expect(res.reservation.status).toBe("CONFIRMED");
      expect(res.reservation.bookingId).toBeTruthy();

      const bal = await getCoinBalance(a);
      expect(bal.balance).toBe(1500);
      const session = await db.classSession.findUniqueOrThrow({ where: { id: res.reservation.sessionId! }, include: { booking: true } });
      expect(session.scheduledStart.toISOString()).toBe(slot.startAt);
      expect(session.status).toBe("SCHEDULED");
      expect(session.booking).toMatchObject({ studentId: a, teacherId, status: "CONFIRMED", type: "HOURLY", amountPaid: 500 });

      // Student and teacher are told.
      expect(await db.notification.count({ where: { userId: a, title: "Class confirmed" } })).toBe(1);
      expect(await db.notification.count({ where: { userId: teacherId, title: "New class booked" } })).toBe(1);

      // Nobody else can have it, and it no longer appears.
      expect((await slotsFor(teacherId, rateId)).slots.map((x) => x.startAt)).not.toContain(slot.startAt);
      await expect(reserve(b, teacherId, rateId, slot.startAt)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
      // The one-step endpoint is refused too.
      await expect(svc.bookClass({ studentId: b, teacherId, rateId, slotStart: new Date(slot.startAt) })).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    });

    it("confirming twice, even simultaneously, creates ONE booking and charges ONCE", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent(2000);
      const slot = (await slotsFor(teacherId, rateId)).slots[14]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);

      const results = await Promise.all(Array.from({ length: 5 }, () => outcome(svc.confirmReservation({ studentId: a, reservationId: held.id }))));
      expect(results.every((r) => r.ok)).toBe(true);
      expect(await db.booking.count({ where: { studentId: a, teacherId } })).toBe(1);
      expect(await db.classSession.count({ where: { booking: { studentId: a, teacherId } } })).toBe(1);
      expect((await getCoinBalance(a)).balance).toBe(1500);
      expect(await db.sessionBilling.count({ where: { studentId: a, teacherId } })).toBe(1);
      const again = await svc.confirmReservation({ studentId: a, reservationId: held.id });
      expect(again.replayed).toBe(true);
      expect((await getCoinBalance(a)).balance).toBe(1500);
    });

    it("insufficient coins leaves the hold in place; topping up lets the same reservation finish", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent(100);
      const slot = (await slotsFor(teacherId, rateId)).slots[15]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);
      await expect(svc.confirmReservation({ studentId: a, reservationId: held.id })).rejects.toMatchObject({ name: "InsufficientCoinsError" });
      expect(await db.booking.count({ where: { studentId: a } })).toBe(0);
      expect((await svc.getReservation(a, held.id)).status).toBe("HELD");
      expect((await getCoinBalance(a)).balance).toBe(100);

      await credit({ userId: a, amount: 1000, type: "PURCHASE", idempotencyKey: `topup:${a}` });
      const ok = await svc.confirmReservation({ studentId: a, reservationId: held.id });
      expect(ok.reservation.status).toBe("CONFIRMED");
      expect((await getCoinBalance(a)).balance).toBe(600);
    });

    it("re-validates at confirmation: a day the teacher blocked after the hold cannot be booked", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const date = tomorrow();
      const slot = (await slotsFor(teacherId, rateId, date)).slots[16]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);
      await db.availabilityException.create({ data: { teacherId, date: new Date(`${date}T00:00:00Z`), kind: "BLOCK", reason: "LEAVE" } });
      await expect(svc.confirmReservation({ studentId: a, reservationId: held.id })).rejects.toMatchObject({ code: "SLOT_TAKEN" });
      expect(await db.booking.count({ where: { studentId: a } })).toBe(0);
      expect((await getCoinBalance(a)).balance).toBe(5000);
    });

    it("a demo can be booked once per teacher", async () => {
      const { teacherId } = await seedTeacher();
      const a = await seedStudent();
      const slots = (await slotsFor(teacherId, null)).slots;
      const first = await reserve(a, teacherId, null, slots[2]!.startAt);
      await svc.confirmReservation({ studentId: a, reservationId: first.id });
      await expect(reserve(a, teacherId, null, slots[5]!.startAt)).rejects.toMatchObject({ name: "DemoAlreadyUsedError" });
    });

    it("only approved teachers can be reserved", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[3]!;
      await db.teacherProfile.update({ where: { userId: teacherId }, data: { status: "REJECTED" } });
      await expect(reserve(a, teacherId, rateId, slot.startAt)).rejects.toMatchObject({ code: "TEACHER_NOT_AVAILABLE" });
    });
  });

  describe("the one-step booking path (older clients)", () => {
    it("books through the same engine and writes the ledger row", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[18]!;
      const booked = await svc.bookClass({ studentId: a, teacherId, rateId, slotStart: new Date(slot.startAt) });
      const row = await db.slotReservation.findUniqueOrThrow({ where: { sessionId: booked.session.id } });
      expect(row.status).toBe("CONFIRMED");
      expect(row.startAt.toISOString()).toBe(slot.startAt);
    });

    it("refuses an off-grid time, and ignores a client-chosen duration", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[19]!;
      const booked = await svc.bookClass({ studentId: a, teacherId, rateId, slotStart: new Date(slot.startAt), durationMinutes: 5 });
      expect(booked.session.scheduledEnd.getTime() - booked.session.scheduledStart.getTime()).toBe(60 * 60_000);
      const offGrid = new Date(new Date(slot.startAt).getTime() + 7 * 60_000 + 3_600_000);
      await expect(svc.bookClass({ studentId: a, teacherId, rateId, slotStart: offGrid })).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    });

    it("simultaneous one-step bookings of one slot: one wins", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const students = await Promise.all(Array.from({ length: 6 }, () => seedStudent()));
      const slot = (await slotsFor(teacherId, rateId)).slots[20]!;
      const results = await Promise.all(students.map((s) => outcome(svc.bookClass({ studentId: s, teacherId, rateId, slotStart: new Date(slot.startAt) }))));
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await db.classSession.count({ where: { booking: { teacherId } } })).toBe(1);
    });
  });

  describe("cancellation and rescheduling", () => {
    it("a cancelled class releases its slot at once, whichever code path cancelled it", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[21]!;
      const held = await reserve(a, teacherId, rateId, slot.startAt);
      const done = await svc.confirmReservation({ studentId: a, reservationId: held.id });

      // A bare status flip, as the teacher-cancel route and the admin action do.
      await db.classSession.update({ where: { id: done.reservation.sessionId! }, data: { status: "CANCELLED" } });
      expect(await db.slotReservation.findUniqueOrThrow({ where: { id: held.id } })).toMatchObject({ status: "RELEASED", releaseReason: "CLASS_CANCELLED" });
      expect((await slotsFor(teacherId, rateId)).slots.map((x) => x.startAt)).toContain(slot.startAt);
      await expect(reserve(b, teacherId, rateId, slot.startAt)).resolves.toMatchObject({ status: "HELD" });
    });

    it("a cancelled class moves from the upcoming list to the cancelled one", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const slot = (await slotsFor(teacherId, rateId)).slots[22]!;
      const { booking, session } = await svc.bookClass({ studentId: a, teacherId, rateId, slotStart: new Date(slot.startAt) });
      const upcoming = () =>
        db.booking.count({ where: { studentId: a, status: { in: ["PENDING", "CONFIRMED"] }, AND: svc.notCalledOffBookingWhere } });
      const cancelled = () => db.booking.count({ where: { studentId: a, AND: svc.cancelledBookingWhere } });
      expect([await upcoming(), await cancelled()]).toEqual([1, 0]);

      // A booking stranded by the old code: session cancelled, booking still CONFIRMED.
      await db.classSession.update({ where: { id: session.id }, data: { status: "CANCELLED" } });
      expect([await upcoming(), await cancelled()]).toEqual([0, 1]);

      await db.$transaction((tx) => svc.closeBookingIfNoSessionsLeft(booking.id, tx));
      expect((await db.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CANCELLED");
      expect([await upcoming(), await cancelled()]).toEqual([0, 1]);
    });

    it("reschedules by claiming the new slot and freeing the old one in one step", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const slots = (await slotsFor(teacherId, rateId)).slots;
      const from = slots[10]!;
      const to = slots[11]!; // one hour later: inside the 60-minute reschedule window
      const held = await reserve(a, teacherId, rateId, from.startAt);
      const done = await svc.confirmReservation({ studentId: a, reservationId: held.id });

      await svc.rescheduleClass({ studentId: a, sessionId: done.reservation.sessionId!, newStart: new Date(to.startAt) });
      const row = await db.slotReservation.findUniqueOrThrow({ where: { sessionId: done.reservation.sessionId! } });
      expect(row.startAt.toISOString()).toBe(to.startAt);
      expect(row.status).toBe("CONFIRMED");

      const now = (await slotsFor(teacherId, rateId)).slots.map((x) => x.startAt);
      expect(now).toContain(from.startAt);
      expect(now).not.toContain(to.startAt);
      await expect(reserve(b, teacherId, rateId, to.startAt)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
      await expect(reserve(b, teacherId, rateId, from.startAt)).resolves.toMatchObject({ status: "HELD" });
      expect(await db.bookingScheduleEvent.count({ where: { sessionId: done.reservation.sessionId!, kind: "RESCHEDULED" } })).toBe(1);
    });

    it("refuses to reschedule into another student's slot", async () => {
      const { teacherId, rateId } = await seedTeacher();
      const a = await seedStudent();
      const b = await seedStudent();
      const slots = (await slotsFor(teacherId, rateId)).slots;
      const mine = await svc.confirmReservation({ studentId: a, reservationId: (await reserve(a, teacherId, rateId, slots[4]!.startAt)).id });
      await svc.confirmReservation({ studentId: b, reservationId: (await reserve(b, teacherId, rateId, slots[5]!.startAt)).id });
      await expect(
        svc.rescheduleClass({ studentId: a, sessionId: mine.reservation.sessionId!, newStart: new Date(slots[5]!.startAt) })
      ).rejects.toMatchObject({ code: "SLOT_TAKEN" });
      expect((await db.classSession.findUniqueOrThrow({ where: { id: mine.reservation.sessionId! } })).scheduledStart.toISOString()).toBe(slots[4]!.startAt);
    });
  });

  describe("time zones and display currency on the real booking path", () => {
    async function bookAcrossZones() {
      const { teacherId, rateId } = await seedTeacher({ timeZone: "America/New_York" });
      const student = await seedStudent();
      await svc.updateDisplayPreferences(student, "STUDENT", { timeZone: "Asia/Kolkata", currency: "USD" });
      const slots = (await slotsFor(teacherId, rateId, tomorrow(), "Asia/Kolkata")).slots;
      const slot = slots[3]!;
      const done = await svc.confirmReservation({ studentId: student, reservationId: (await reserve(student, teacherId, rateId, slot.startAt)).id });
      return { teacherId, rateId, student, slots, slot, sessionId: done.reservation.sessionId! };
    }
    const messageFor = async (userId: string, title: string) =>
      (await db.notification.findFirstOrThrow({ where: { userId, title }, orderBy: { createdAt: "desc" } })).message;

    it("stores the chosen instant, charges coins, and tells each side the time in their own zone", async () => {
      const { teacherId, student, slot, sessionId } = await bookAcrossZones();

      expect((await db.classSession.findUniqueOrThrow({ where: { id: sessionId } })).scheduledStart.toISOString()).toBe(slot.startAt);
      // A display currency changes nothing about the money: ₹500 is 500 coins.
      expect((await getCoinBalance(student)).balance).toBe(4500);
      expect(await messageFor(student, "Class confirmed")).toContain("Asia/Kolkata (GMT+5:30)");
      expect(await messageFor(teacherId, "New class booked")).toContain("America/New York (GMT-");
    });

    it("writes both times of a reschedule in the teacher's zone", async () => {
      const { teacherId, student, slots, sessionId } = await bookAcrossZones();
      await svc.rescheduleClass({ studentId: student, sessionId, newStart: new Date(slots[4]!.startAt) });
      const message = await messageFor(teacherId, "Class rescheduled");
      expect(message.match(/America\/New York/g)).toHaveLength(2);
    });

    it("keeps a booked class at the same instant when the teacher changes zone", async () => {
      const { teacherId, slot, sessionId } = await bookAcrossZones();

      const saved = await svc.updateDisplayPreferences(teacherId, "TEACHER", { timeZone: "Europe/London", timeZoneSource: "manual" });

      expect(saved).toMatchObject({ timeZone: "Europe/London", timeZoneIsManual: true });
      expect((await db.classSession.findUniqueOrThrow({ where: { id: sessionId } })).scheduledStart.toISOString()).toBe(slot.startAt);
    });

    it("persists preferences and leaves a chosen zone alone when another is detected", async () => {
      const student = await seedStudent(0);
      await svc.updateDisplayPreferences(student, "STUDENT", { timeZone: "Asia/Dubai", currency: "AED" });
      await svc.updateDisplayPreferences(student, "STUDENT", { timeZone: "Europe/London", timeZoneSource: "detected" });

      expect(await svc.getDisplayPreferences(student, "STUDENT")).toMatchObject({
        timeZone: "Asia/Dubai",
        timeZoneIsManual: true,
        currency: "AED",
        currencyIsChosen: true,
      });
    });
  });

  describe("teacher preferences are honoured by the real booking path", () => {
    it("the daily cap stops further bookings that day", async () => {
      const { teacherId, rateId } = await seedTeacher({ prefs: { maxBookingsPerDay: 1 } });
      const a = await seedStudent();
      const b = await seedStudent();
      const slots = (await slotsFor(teacherId, rateId)).slots;
      await svc.confirmReservation({ studentId: a, reservationId: (await reserve(a, teacherId, rateId, slots[9]!.startAt)).id });
      expect((await slotsFor(teacherId, rateId)).slots).toEqual([]);
      await expect(reserve(b, teacherId, rateId, slots[15]!.startAt)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    });

    it("the buffer keeps every other class type clear of a booked class", async () => {
      // 30-minute classes with a 30-minute buffer: the hourly grid steps 60 minutes,
      // the 45-minute demo grid steps 75, so demo slots can land near an hourly class.
      const { teacherId, rateId } = await seedTeacher({ prefs: { classMinutes: 30, slotIntervalMinutes: 30, bufferMinutes: 30 } });
      const a = await seedStudent();
      const hourly = (await slotsFor(teacherId, rateId)).slots;
      expect(new Date(hourly[1]!.startAt).getTime() - new Date(hourly[0]!.startAt).getTime()).toBe(60 * 60_000);
      const booked = hourly[10]!;
      await svc.confirmReservation({ studentId: a, reservationId: (await reserve(a, teacherId, rateId, booked.startAt)).id });

      const bStart = new Date(booked.startAt).getTime();
      const bEnd = new Date(booked.endAt).getTime();
      const demos = (await slotsFor(teacherId, null)).slots;
      expect(demos.length).toBeGreaterThan(10);
      for (const d of demos) {
        const s = new Date(d.startAt).getTime();
        const e = new Date(d.endAt).getTime();
        expect(e <= bStart - 30 * 60_000 || s >= bEnd + 30 * 60_000).toBe(true);
      }
    });
  });

  describe("the database itself refuses a double booking", () => {
    const insert = (teacherId: string, studentId: string, start: string, end: string, status: "HELD" | "CONFIRMED" | "RELEASED") =>
      db.slotReservation.create({
        data: {
          teacherId, studentId, startAt: new Date(start), endAt: new Date(end), bookingType: "HOURLY", durationMinutes: 60,
          quotedCoins: 1, status, expiresAt: new Date(Date.now() + 600_000), idempotencyKey: key(),
        },
      });

    it("rejects overlapping active ranges for one teacher, even with no application code involved", async () => {
      const { teacherId } = await seedTeacher();
      const a = await seedStudent(0);
      const b = await seedStudent(0);
      await insert(teacherId, a, "2030-01-01T10:00:00Z", "2030-01-01T11:00:00Z", "HELD");
      await expect(insert(teacherId, b, "2030-01-01T10:30:00Z", "2030-01-01T11:30:00Z", "HELD")).rejects.toThrow(/SlotReservation_no_overlap|exclusion/);
      await expect(insert(teacherId, b, "2030-01-01T10:00:00Z", "2030-01-01T11:00:00Z", "CONFIRMED")).rejects.toThrow(/SlotReservation_no_overlap|exclusion/);
    });

    it("allows back-to-back ranges, other teachers, and released rows", async () => {
      const t1 = await seedTeacher();
      const t2 = await seedTeacher();
      const a = await seedStudent(0);
      await insert(t1.teacherId, a, "2030-02-01T10:00:00Z", "2030-02-01T11:00:00Z", "HELD");
      await insert(t1.teacherId, a, "2030-02-01T11:00:00Z", "2030-02-01T12:00:00Z", "HELD"); // touching, not overlapping
      await insert(t2.teacherId, a, "2030-02-01T10:00:00Z", "2030-02-01T11:00:00Z", "HELD"); // different teacher
      await insert(t1.teacherId, a, "2030-02-01T10:00:00Z", "2030-02-01T11:00:00Z", "RELEASED"); // inactive
    });
  });
});
