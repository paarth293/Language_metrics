/**
 * End to end: the real HTTP routes of a running teacher-web server, backed by a
 * real Postgres. Nothing is mocked.
 *
 * Skipped unless BOOKING_E2E_URL is set, and it refuses to run unless
 * DATABASE_URL is a local database named ledger_*, so it can never touch
 * production data.
 *
 *   BOOKING_E2E_URL=http://localhost:3100 \
 *   BOOKING_E2E_PRIVATE_KEY_FILE=priv.pem \
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:54330/ledger_booking \
 *   npx vitest run --config vitest.e2e.config.mts
 *
 * The server must have been started with the same DATABASE_URL and the public
 * half of that key as JWT_PUBLIC_KEY.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { SignJWT, importPKCS8 } from "jose";

const base = process.env.BOOKING_E2E_URL;
const dbUrl = process.env.DATABASE_URL ?? "";

// Response bodies are read loosely on purpose: the test asserts on the fields it cares about.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

describe.skipIf(!base)("teacher availability → student booking, over HTTP", () => {
  let db: typeof import("@repo/database").db;
  let credit: typeof import("@repo/database").credit;
  let getCoinBalance: (userId: string) => Promise<number>;
  let privateKey: CryptoKey;

  const everyone: string[] = [];
  const tz = "UTC";

  async function token(userId: string, role: "TEACHER" | "STUDENT") {
    return new SignJWT({ role, emailVerified: true })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(userId)
      .setIssuer("lm-auth")
      .setAudience("lm-teacher-web")
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(privateKey);
  }

  type Actor = { id: string; jwt: string };
  async function http(actor: Actor | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: base!,
        ...(actor ? { Cookie: `lm_teacher_access_token=${actor.jwt}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Json;
    return { status: res.status, json };
  }

  let teacher: Actor;
  let rateId: string;
  async function newStudent(coins = 5000): Promise<Actor> {
    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@e2e.test`, role: "STUDENT", emailVerified: true } as never });
    await db.studentProfile.create({ data: { userId: id, name: `Student ${id.slice(0, 4)}`, languageToLearn: "French" } });
    if (coins) await credit({ userId: id, amount: coins, type: "BONUS", idempotencyKey: `e2e:${id}` });
    everyone.push(id);
    return { id, jwt: await token(id, "STUDENT") };
  }

  // The next Monday and Tuesday that are comfortably in the future.
  const dayKey = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const nextWeekday = (dow: number) => {
    for (let i = 3; i < 14; i++) {
      const k = dayKey(i);
      if (new Date(`${k}T00:00:00Z`).getUTCDay() === dow) return k;
    }
    throw new Error("unreachable");
  };
  const monday = nextWeekday(1);
  const tuesday = nextWeekday(2);
  const at = (day: string, hour: number) => `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const key = () => `e2e-${randomUUID()}`;
  const reserve = (s: Actor, startAt: string) =>
    http(s, "POST", `/api/students/teacher/${teacher.id}/reservations`, { classType: rateId, slotStart: startAt, timeZone: tz }, { "Idempotency-Key": key() });
  const slotsOn = async (s: Actor, day: string) =>
    ((await http(s, "GET", `/api/students/teacher/${teacher.id}/availability/slots?classType=${rateId}&tz=${tz}&date=${day}`)).json.slots as { startAt: string }[]).map((x) => x.startAt);
  const datesFor = async (s: Actor) =>
    ((await http(s, "GET", `/api/students/teacher/${teacher.id}/availability/dates?classType=${rateId}&tz=${tz}&from=${dayKey(0)}&to=${dayKey(28)}`)).json.dates as { date: string }[]).map((d) => d.date);

  beforeAll(async () => {
    const local = /@(127\.0\.0\.1|localhost):\d+\/ledger_[a-z0-9_]+/.test(dbUrl);
    if (!local) throw new Error("Refusing to run: DATABASE_URL must be a local database named ledger_*.");
    const database = await import("@repo/database");
    ({ db, credit } = database);
    // Spendable coins: what a purchase is checked against (held coins are not spendable).
    getCoinBalance = async (userId) => (await database.getCoinBalance(userId)).balance;
    privateKey = await importPKCS8(readFileSync(process.env.BOOKING_E2E_PRIVATE_KEY_FILE!, "utf8"), "RS256");

    const id = randomUUID();
    await db.user.create({ data: { id, email: `${id}@e2e.test`, role: "TEACHER", emailVerified: true } as never });
    await db.teacherProfile.create({ data: { userId: id, name: "Teacher E2E", experienceLevel: "EXPERIENCED", status: "APPROVED", timeZone: tz } });
    rateId = (await db.teacherRate.create({ data: { teacherId: id, type: "HOURLY", amount: 50_000, currency: "INR" } })).id;
    everyone.push(id);
    teacher = { id, jwt: await token(id, "TEACHER") };
  });

  afterAll(async () => {
    if (!db) return;
    await db.bookingScheduleEvent.deleteMany({ where: { teacherId: teacher.id } });
    await db.slotReservation.deleteMany({ where: { teacherId: teacher.id } });
    const bookings = await db.booking.findMany({ where: { teacherId: teacher.id }, select: { id: true } });
    const b = bookings.map((x) => x.id);
    await db.sessionBilling.deleteMany({ where: { classSession: { bookingId: { in: b } } } }).catch(() => {});
    await db.classSession.deleteMany({ where: { bookingId: { in: b } } }).catch(() => {});
    await db.booking.deleteMany({ where: { id: { in: b } } }).catch(() => {});
    await db.availabilityException.deleteMany({ where: { teacherId: teacher.id } });
  });

  it("1. the teacher sets Monday 9–12 and Tuesday 14–18 and booking preferences", async () => {
    const prefs = await http(teacher, "PUT", "/api/teachers/availability/preferences", {
      classMinutes: 60, slotIntervalMinutes: 60, bufferMinutes: 0, minNoticeMinutes: 0, maxAdvanceDays: 60, maxBookingsPerDay: null,
    });
    expect(prefs.status).toBe(200);
    const saved = await http(teacher, "PUT", "/api/teachers/availability", {
      timeZone: tz,
      availability: [
        { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" },
        { dayOfWeek: 2, startTime: "14:00", endTime: "18:00" },
      ],
    });
    expect(saved.status).toBe(200);
    const view = await http(teacher, "GET", "/api/teachers/availability");
    expect(view.json.weekly).toHaveLength(2);
    expect(view.json.preferences.classMinutes).toBe(60);
  });

  let a: Actor, b: Actor;
  let reservationId: string;
  it("2. a student sees only the teacher's real dates and slots", async () => {
    a = await newStudent();
    b = await newStudent();
    const dates = await datesFor(a);
    expect(dates).toContain(monday);
    expect(dates).toContain(tuesday);
    // Nothing on a day the teacher doesn't work.
    const wed = nextWeekday(3);
    expect(dates).not.toContain(wed);
    expect(await slotsOn(a, monday)).toEqual([at(monday, 9), at(monday, 10), at(monday, 11)]);
    expect(await slotsOn(a, tuesday)).toEqual([14, 15, 16, 17].map((h) => at(tuesday, h)));
    expect((await http(a, "GET", `/api/students/teacher/${teacher.id}/availability/slots?classType=${rateId}&tz=${tz}&date=${wed}`)).json.slots).toEqual([]);
  });

  it("3. the student holds Monday 9:00; a second student can no longer select or reserve it", async () => {
    const r = await reserve(a, at(monday, 9));
    expect(r.status).toBe(201);
    expect(r.json.reservation.status).toBe("HELD");
    expect(r.json.reservation.coins).toBe(500);
    reservationId = r.json.reservation.id;

    expect(await slotsOn(b, monday)).toEqual([at(monday, 10), at(monday, 11)]);
    const clash = await reserve(b, at(monday, 9));
    expect(clash.status).toBe(409);
    expect(clash.json.code).toBe("SLOT_TAKEN");
    expect(clash.json.error).toBe("This slot is no longer available. Please select another time.");
  });

  let bookingId: string;
  it("4. paying confirms the class once, charging coins once, even if the request is repeated at the same time", async () => {
    const before = await getCoinBalance(a.id);
    const results = await Promise.all(Array.from({ length: 4 }, () => http(a, "POST", `/api/students/reservations/${reservationId}/confirm`)));
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const ids = new Set(results.map((r) => r.json.booking?.id));
    expect(ids.size).toBe(1);
    bookingId = [...ids][0] as string;
    expect(before - (await getCoinBalance(a.id))).toBe(500);
    expect(await db.booking.count({ where: { teacherId: teacher.id, studentId: a.id } })).toBe(1);
  });

  it("5. the teacher's schedule and sessions show the class with student, time, duration and payment", async () => {
    const range = await http(teacher, "GET", `/api/teachers/schedule?from=${encodeURIComponent(at(monday, 0))}&to=${encodeURIComponent(at(tuesday, 23))}`);
    expect(range.status).toBe(200);
    const s = (range.json.sessions as Json[]).find((x) => x.booking.id === bookingId)!;
    expect(s.student.name).toMatch(/^Student/);
    // Same instant whatever offset the server writes it with.
    expect(new Date(s.scheduledStart).toISOString()).toBe(at(monday, 9));
    expect(new Date(s.scheduledEnd).getTime() - new Date(s.scheduledStart).getTime()).toBe(3_600_000);
    expect(range.json.holds).toEqual([]);

    const list = await http(teacher, "GET", "/api/teachers/schedule");
    const row = ([...list.json.upcoming, ...list.json.past] as Json[]).find((x) => x.id === bookingId)!;
    expect(row.nextSession.paymentStatus).toBe("HELD");
  });

  it("6. the student's class details show payment, and the slot is gone for everyone", async () => {
    const session = await db.classSession.findFirstOrThrow({ where: { bookingId }, select: { id: true } });
    const details = await http(a, "GET", `/api/students/classes/${session.id}`);
    expect(details.status).toBe(200);
    expect(details.json.class).toMatchObject({ type: "HOURLY", durationMinutes: 60, startAt: at(monday, 9) });
    expect(details.json.class.payment).toMatchObject({ status: "HELD", coins: 500 });
    expect(await slotsOn(b, monday)).not.toContain(at(monday, 9));
    // One-step booking can't take it either.
    const direct = await http(b, "POST", `/api/students/teacher/${teacher.id}/book`, { rateId, slotStart: at(monday, 9) });
    expect(direct.status).toBe(409);
  });

  it("7. blocking that day warns about the booked class, keeps it, and closes the day to students", async () => {
    const body = { date: monday, kind: "BLOCK", reason: "HOLIDAY" };
    const warn = await http(teacher, "POST", "/api/teachers/availability/exceptions", body);
    expect(warn.status).toBe(409);
    expect(warn.json.code).toBe("SCHEDULE_CONFLICT");
    expect(warn.json.conflicts).toHaveLength(1);
    expect(await db.availabilityException.count({ where: { teacherId: teacher.id } })).toBe(0); // nothing applied silently

    const ok = await http(teacher, "POST", "/api/teachers/availability/exceptions", { ...body, acknowledgeConflicts: true });
    expect(ok.status).toBe(201);
    const still = await db.classSession.findFirstOrThrow({ where: { bookingId } });
    expect(still.status).toBe("SCHEDULED"); // never cancelled by an edit
    expect(await datesFor(b)).not.toContain(monday);
    expect(await datesFor(b)).toContain(tuesday);

    const removed = await http(teacher, "DELETE", `/api/teachers/availability/exceptions/${ok.json.exception.id}`);
    expect(removed.status).toBe(200);
    expect(await datesFor(b)).toContain(monday);
  });

  it("8. cancelling releases the slot and refunds, and the other student can then take it", async () => {
    const before = await getCoinBalance(a.id);
    const cancel = await http(a, "POST", `/api/students/classes/${bookingId}/cancel`);
    expect(cancel.status).toBe(200);
    expect(await getCoinBalance(a.id)).toBe(before + 500);
    const res = await db.slotReservation.findUniqueOrThrow({ where: { id: reservationId } });
    expect(res.status).toBe("RELEASED");
    const take = await reserve(b, at(monday, 9));
    expect(take.status).toBe(201);
    expect((await http(b, "DELETE", `/api/students/reservations/${take.json.reservation.id}`)).status).toBe(200);
  });

  it("9. six students race for one slot: exactly one wins", async () => {
    const racers = await Promise.all(Array.from({ length: 6 }, () => newStudent()));
    const results = await Promise.all(racers.map((s) => reserve(s, at(tuesday, 15))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    expect(await db.slotReservation.count({ where: { teacherId: teacher.id, startAt: new Date(at(tuesday, 15)), status: "HELD" } })).toBe(1);
  });

  it("10. a held slot that is never paid for expires and is offered again", async () => {
    const [held] = await db.slotReservation.findMany({ where: { teacherId: teacher.id, startAt: new Date(at(tuesday, 15)), status: "HELD" } });
    await db.slotReservation.update({ where: { id: held!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const c = await newStudent();
    expect(await slotsOn(c, tuesday)).toContain(at(tuesday, 15));
    expect((await reserve(c, at(tuesday, 15))).status).toBe(201);
  });

  it("11. access is enforced: no login, wrong role, someone else's reservation", async () => {
    expect((await http(null, "GET", `/api/students/teacher/${teacher.id}/availability/dates?classType=${rateId}&tz=${tz}`)).status).toBe(401);
    expect((await http(teacher, "GET", `/api/students/teacher/${teacher.id}/availability/dates?classType=${rateId}&tz=${tz}`)).status).toBe(403);
    expect((await http(a, "GET", "/api/teachers/availability")).status).toBe(403);
    const mine = await reserve(a, at(tuesday, 16));
    expect(mine.status).toBe(201);
    expect((await http(b, "GET", `/api/students/reservations/${mine.json.reservation.id}`)).status).toBe(404);
    expect((await http(b, "DELETE", `/api/students/reservations/${mine.json.reservation.id}`)).status).toBe(404);
    expect((await http(b, "POST", `/api/students/reservations/${mine.json.reservation.id}/confirm`)).status).toBe(404);
    // Bad input is a 400, not a crash.
    expect((await http(a, "POST", `/api/students/teacher/${teacher.id}/reservations`, { classType: rateId, slotStart: "nope", timeZone: tz }, { "Idempotency-Key": key() })).status).toBeGreaterThanOrEqual(400);
    expect((await http(teacher, "POST", "/api/teachers/availability/exceptions", { date: "not-a-date", kind: "BLOCK" })).status).toBe(400);
  });
});
