/**
 * The ledger against a REAL Postgres: the SQL, the constraints, the trigger and
 * row locking, which no mock can prove.
 *
 * Skipped unless LEDGER_TEST_DATABASE_URL is set, and even then it refuses to
 * run against anything but a local database named `ledger_*`, so it can never
 * touch production no matter what DATABASE_URL a developer has.
 *
 *   createdb ledger_scratch
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:54329/ledger_scratch \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:54329/ledger_scratch \
 *     npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:54329/ledger_scratch \
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:54329/ledger_scratch \
 *     npx vitest run src/teacher-earnings.db.test.ts
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.LEDGER_TEST_DATABASE_URL;
const enabled = Boolean(url);

function assertSafeScratchDatabase() {
  const target = new URL(url!);
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname);
  const scratchName = target.pathname.replace(/^\//, "").startsWith("ledger_");
  if (!local || !scratchName || process.env.DATABASE_URL !== url) {
    throw new Error("Refusing to run: the ledger DB test only runs against a local database named ledger_* that DATABASE_URL also points at.");
  }
}

describe.skipIf(!enabled)("teacher earnings ledger on a real database", () => {
  // Loaded after the safety check, never at module scope, so a mis-set
  // environment cannot even construct a client against the wrong database.
  let db: typeof import("@repo/database").db;
  let mod: typeof import("./teacher-earnings");
  let report: typeof import("./teacher-earnings-report");
  let financials: typeof import("./platform-financials");
  let recon: typeof import("./earnings-reconciliation");
  let settlement: typeof import("./settlement");

  const teacherA = randomUUID();
  const teacherB = randomUUID();
  const student = randomUUID();
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

  async function seedUser(id: string, role: "TEACHER" | "STUDENT") {
    await db.user.create({ data: { id, email: `${id}@ledger.test`, role } });
    if (role === "TEACHER") await db.teacherProfile.create({ data: { userId: id, name: `Teacher ${id.slice(0, 4)}`, experienceLevel: "EXPERIENCED" } });
    else await db.studentProfile.create({ data: { userId: id, name: "Asha Student", languageToLearn: "French" } });
  }

  /** A class with a booking, session and billing row. `capture` also writes the coin SPEND. */
  async function seedClass(opts: { teacherId: string; coins: number; billing: "HELD" | "SETTLED" | "REFUNDED"; session?: "SCHEDULED" | "COMPLETED"; pct?: number; capture?: boolean; settledHoursAgo?: number }) {
    const pct = opts.pct ?? 30;
    const commission = Math.floor((opts.coins * pct + 50) / 100);
    const booking = await db.booking.create({
      data: {
        studentId: student, teacherId: opts.teacherId, type: "HOURLY",
        status: opts.session === "COMPLETED" ? "COMPLETED" : "CONFIRMED",
        amountPaid: opts.billing === "REFUNDED" ? 0 : opts.coins, commissionPct: pct,
        commissionAmount: opts.billing === "REFUNDED" ? 0 : commission, teacherEarnings: opts.billing === "REFUNDED" ? 0 : opts.coins - commission,
      },
    });
    const start = opts.session === "COMPLETED" ? hoursAgo((opts.settledHoursAgo ?? 48) + 1) : new Date(now.getTime() + 86_400_000);
    const session = await db.classSession.create({
      data: { bookingId: booking.id, scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3_600_000), status: opts.session ?? "SCHEDULED" },
    });
    await db.sessionBilling.create({
      data: {
        classSessionId: session.id, studentId: student, teacherId: opts.teacherId, heldCoins: opts.coins, coinsPerMinute: 1,
        status: opts.billing, chargedCoins: opts.billing === "SETTLED" ? opts.coins : 0, refundedCoins: opts.billing === "REFUNDED" ? opts.coins : 0,
        settledAt: opts.billing === "HELD" ? null : hoursAgo(opts.settledHoursAgo ?? 48),
      },
    });
    if (opts.capture) {
      await db.coinTransaction.create({ data: { userId: student, type: "SPEND", amount: -opts.coins, idempotencyKey: `settle:${session.id}:spend`, classSessionId: session.id, bookingId: booking.id } });
    }
    return { bookingId: booking.id, sessionId: session.id };
  }

  const earn = (teacherId: string, cls: { bookingId: string; sessionId: string }, coins: number, settledAt: Date) =>
    db.$transaction((tx) => mod.syncClassEarning(tx, { teacherId, bookingId: cls.bookingId, classSessionId: cls.sessionId, chargedCoins: coins, commissionPct: 30, source: "SETTLEMENT", settledAt }));

  beforeAll(async () => {
    assertSafeScratchDatabase();
    ({ db } = await import("@repo/database"));
    mod = await import("./teacher-earnings");
    report = await import("./teacher-earnings-report");
    financials = await import("./platform-financials");
    recon = await import("./earnings-reconciliation");
    settlement = await import("./settlement");
    // Platform totals are global, so start from empty. Safe: the guard above
    // limits this to a local scratch database. TRUNCATE is not a row trigger event.
    await db.$executeRawUnsafe(`TRUNCATE "User", "TeacherLedgerEntry", "Payout", "CoinTransaction", "SessionBilling", "ClassSession", "Booking" RESTART IDENTITY CASCADE`);
    await seedUser(teacherA, "TEACHER");
    await seedUser(teacherB, "TEACHER");
    await seedUser(student, "STUDENT");
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  // ── the table's own guarantees ───────────────────────────────────────────
  describe("database constraints", () => {
    it("one CLASS_EARNING per class, enforced by the database even without the idempotency key", async () => {
      const cls = await seedClass({ teacherId: teacherA, coins: 1000, billing: "SETTLED", session: "COMPLETED", capture: true });
      await earn(teacherA, cls, 1000, hoursAgo(48));
      await expect(
        db.teacherLedgerEntry.create({ data: { teacherId: teacherA, kind: "CLASS_EARNING", bookingId: cls.bookingId, classSessionId: cls.sessionId, grossAmount: 1000, commissionPct: 30, commissionAmount: 300, teacherAmount: 700, idempotencyKey: `other-key:${randomUUID()}`, source: "ADMIN" } })
      ).rejects.toThrow(/Unique constraint|duplicate key/i);
    });

    it("rejects a row that does not split exactly", async () => {
      await expect(
        db.teacherLedgerEntry.create({ data: { teacherId: teacherA, kind: "ADJUSTMENT", grossAmount: 1000, commissionAmount: 300, teacherAmount: 699, idempotencyKey: randomUUID(), source: "ADMIN" } })
      ).rejects.toThrow(/split_check|check constraint/i);
    });

    it("rejects an earning with a negative share and a commission over 100%", async () => {
      await expect(
        db.teacherLedgerEntry.create({ data: { teacherId: teacherA, kind: "CLASS_EARNING", grossAmount: 100, commissionPct: 30, commissionAmount: 130, teacherAmount: -30, idempotencyKey: randomUUID(), source: "ADMIN" } })
      ).rejects.toThrow(/check constraint/i);
      await expect(
        db.teacherLedgerEntry.create({ data: { teacherId: teacherA, kind: "ADJUSTMENT", grossAmount: 0, commissionPct: 101, commissionAmount: 0, teacherAmount: 0, idempotencyKey: randomUUID(), source: "ADMIN" } })
      ).rejects.toThrow(/check constraint/i);
    });

    it("is append-only: an UPDATE or DELETE is refused by the database", async () => {
      const row = await db.teacherLedgerEntry.findFirstOrThrow({ where: { teacherId: teacherA } });
      await expect(db.teacherLedgerEntry.update({ where: { id: row.id }, data: { teacherAmount: 1 } })).rejects.toThrow(/append-only/);
      await expect(db.teacherLedgerEntry.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
      await expect(db.$executeRaw`UPDATE "TeacherLedgerEntry" SET "teacherAmount" = 1`).rejects.toThrow(/append-only/);
    });

    it("a ledger row cannot be orphaned by deleting its class or teacher", async () => {
      const row = await db.teacherLedgerEntry.findFirstOrThrow({ where: { teacherId: teacherA, kind: "CLASS_EARNING" } });
      await expect(db.classSession.delete({ where: { id: row.classSessionId! } })).rejects.toThrow(/foreign key|Foreign key/i);
    });
  });

  // ── writing earnings ─────────────────────────────────────────────────────
  describe("syncClassEarning", () => {
    it("a ₹1,000 class records gross 1000, commission 300, teacher 700 dated at settlement", async () => {
      const cls = await seedClass({ teacherId: teacherB, coins: 1000, billing: "SETTLED", session: "COMPLETED", capture: true, settledHoursAgo: 72 });
      const settledAt = hoursAgo(72);
      const r = await earn(teacherB, cls, 1000, settledAt);
      expect(r).toMatchObject({ action: "created", teacherAmount: 700 });
      const row = await db.teacherLedgerEntry.findFirstOrThrow({ where: { classSessionId: cls.sessionId } });
      expect(row).toMatchObject({ kind: "CLASS_EARNING", grossAmount: 1000, commissionAmount: 300, teacherAmount: 700, commissionPct: 30 });
      expect(row.createdAt.getTime()).toBe(settledAt.getTime());
    });

    it("20 concurrent settlements of one class (separate connections' worth of transactions) create exactly one row", async () => {
      const cls = await seedClass({ teacherId: teacherB, coins: 500, billing: "SETTLED", session: "COMPLETED", capture: true });
      const results = await Promise.allSettled(Array.from({ length: 20 }, () => earn(teacherB, cls, 500, hoursAgo(48))));
      expect(results.every((r) => r.status === "fulfilled")).toBe(true);
      const rows = await db.teacherLedgerEntry.findMany({ where: { classSessionId: cls.sessionId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ grossAmount: 500, commissionAmount: 150, teacherAmount: 350 });
    });

    it("a re-settle for less writes a reversal and keeps the original; a refund reverses pro rata", async () => {
      const cls = await seedClass({ teacherId: teacherB, coins: 1000, billing: "SETTLED", session: "COMPLETED", capture: true });
      await earn(teacherB, cls, 1000, hoursAgo(48));
      await earn(teacherB, cls, 400, hoursAgo(48));
      const rows = await db.teacherLedgerEntry.findMany({ where: { classSessionId: cls.sessionId }, orderBy: { createdAt: "asc" } });
      expect(rows.map((r) => r.kind).sort()).toEqual(["CLASS_EARNING", "REVERSAL"]);
      expect(rows.reduce((n, r) => n + r.teacherAmount, 0)).toBe(280);
      expect(rows.reduce((n, r) => n + r.commissionAmount, 0)).toBe(120);

      await db.$transaction((tx) => mod.reverseClassEarning(tx, { classSessionId: cls.sessionId, refundedCoins: 200, source: "ADMIN" }));
      const after = await db.teacherLedgerEntry.findMany({ where: { classSessionId: cls.sessionId } });
      expect(after.reduce((n, r) => n + r.grossAmount, 0)).toBe(200);
      expect(after.reduce((n, r) => n + r.teacherAmount, 0)).toBe(140);
    });
  });

  // ── reading it back ──────────────────────────────────────────────────────
  describe("summary, report and isolation", () => {
    let t: string;
    beforeAll(async () => {
      // A fresh teacher with a known history: ₹700 payable, ₹350 still pending (month not closed),
      // two upcoming paid classes (1000 + 500 coins), one payout of 200.
      t = randomUUID();
      await seedUser(t, "TEACHER");
      const old = await seedClass({ teacherId: t, coins: 1000, billing: "SETTLED", session: "COMPLETED", capture: true, settledHoursAgo: 100 });
      // A class whose month has closed: payable. Also written directly, with a
      // past release time, so the balances below do not depend on today's date.
      await db.teacherLedgerEntry.create({
        data: {
          teacherId: t, kind: "CLASS_EARNING", bookingId: old.bookingId, classSessionId: old.sessionId,
          grossAmount: 1000, commissionPct: 30, commissionAmount: 300, teacherAmount: 700,
          availableAt: hoursAgo(1), idempotencyKey: `earning:${old.sessionId}`,
          source: "SETTLEMENT", createdAt: hoursAgo(100),
        },
      });
      const fresh = await seedClass({ teacherId: t, coins: 500, billing: "SETTLED", session: "COMPLETED", capture: true, settledHoursAgo: 2 });
      // A class whose month has not closed yet. Written directly with a future
      // release time so this test does not depend on what day of the month it runs.
      await db.teacherLedgerEntry.create({
        data: {
          teacherId: t, kind: "CLASS_EARNING", bookingId: fresh.bookingId, classSessionId: fresh.sessionId,
          grossAmount: 500, commissionPct: 30, commissionAmount: 150, teacherAmount: 350,
          availableAt: new Date(now.getTime() + 3_600_000), idempotencyKey: `earning:${fresh.sessionId}`,
          source: "SETTLEMENT", createdAt: hoursAgo(2),
        },
      });
      await seedClass({ teacherId: t, coins: 1000, billing: "HELD" });
      await seedClass({ teacherId: t, coins: 500, billing: "HELD" });
      await seedClass({ teacherId: t, coins: 300, billing: "REFUNDED", session: "COMPLETED" });
      await mod.createLedgerPayout({ teacherId: t, amount: 200, note: "first payout" });
    });

    it("balances: released minus paid is available; held money stays pending; upcoming is separate", async () => {
      const s = await report.getEarningsSummary(t, 0, now);
      expect(s.balances).toMatchObject({ totalEarned: 1050, pending: 350, paidOut: 200, available: 500, overpaid: 0, gross: 1500, commission: 450 });
      expect(s.balances.upcoming).toEqual({ classes: 2, gross: 1500, commission: 450, teacher: 1050 });
      expect(s.rollups.lifetime).toEqual({ earned: 1050, classes: 2 });
    });

    it("matches the pure definition over the same rows", async () => {
      const rows = await db.teacherLedgerEntry.findMany({ where: { teacherId: t } });
      const pure = mod.summarizeLedger(rows, now);
      const sql = await mod.getEarningsBalances(t, now);
      expect(sql).toEqual(pure);
    });

    it("cannot pay out more than is available, and the refusal changes nothing", async () => {
      await expect(mod.createLedgerPayout({ teacherId: t, amount: 501, note: "too much" })).rejects.toMatchObject({ code: "INSUFFICIENT_AVAILABLE" });
      expect(await db.payout.count({ where: { teacherId: t } })).toBe(1);
      expect((await mod.getEarningsBalances(t, now)).available).toBe(500);
    });

    it("two simultaneous payouts that together exceed the balance: exactly one succeeds", async () => {
      const results = await Promise.allSettled([
        mod.createLedgerPayout({ teacherId: t, amount: 300, note: "a" }),
        mod.createLedgerPayout({ teacherId: t, amount: 300, note: "b" }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
      expect((await mod.getEarningsBalances(t, now)).available).toBe(200);
    });

    it("a failed payout returns to the balance exactly once", async () => {
      const p = await db.payout.findFirstOrThrow({ where: { teacherId: t, transactionRef: { in: ["a", "b"] } } });
      const before = (await mod.getEarningsBalances(t, now)).available;
      // Same order as the admin route: the status moves to FAILED, then the debit is returned.
      const failed = await db.payout.update({ where: { id: p.id }, data: { status: "FAILED" } });
      for (let i = 0; i < 3; i++) await db.$transaction((tx) => mod.returnFailedPayout(tx, failed));
      expect((await mod.getEarningsBalances(t, now)).available).toBe(before + p.amount);
    });

    it("history is filter-aware: totals describe exactly the rows listed", async () => {
      const q = (over: Partial<import("./teacher-earnings-report").EarningsQuery> = {}) => ({ range: "all" as const, view: "all" as const, tzOffsetMinutes: 0, limit: 50, ...over });
      const completed = await report.getTeacherEarningsReport(t, q({ view: "completed" }), now);
      expect(completed.history.rows.map((r) => r.kind)).toEqual(["CLASS_EARNING", "CLASS_EARNING"]);
      expect(completed.period).toMatchObject({ gross: 1500, commission: 450, earned: 1050, classes: 2 });

      const pending = await report.getTeacherEarningsReport(t, q({ view: "pending" }), now);
      expect(pending.history.rows).toHaveLength(1);
      expect(pending.period).toMatchObject({ earned: 350, classes: 1 });

      const available = await report.getTeacherEarningsReport(t, q({ view: "available" }), now);
      expect(available.period).toMatchObject({ earned: 700 });

      const paid = await report.getTeacherEarningsReport(t, q({ view: "paid" }), now);
      expect(paid.history.rows.every((r) => r.kind === "PAYOUT")).toBe(true);
      expect(paid.period.paidOut).toBeGreaterThan(0);

      const upcoming = await report.getTeacherEarningsReport(t, q({ view: "upcoming" }), now);
      expect(upcoming.upcomingClasses).toHaveLength(2);
      expect(upcoming.period).toMatchObject({ gross: 1500, commission: 450, earned: 1050, classes: 2 });
      // Expected money never enters what has been earned.
      expect(upcoming.balances.totalEarned).toBe(1050);
    });

    it("a date range keeps only rows settled inside it", async () => {
      const q = { range: "custom" as const, view: "completed" as const, tzOffsetMinutes: 0, limit: 50, from: hoursAgo(10), to: new Date(now.getTime() + 3_600_000) };
      const r = await report.getTeacherEarningsReport(t, q, now);
      expect(r.history.rows).toHaveLength(1);
      expect(r.period).toMatchObject({ earned: 350, classes: 1 });
    });

    it("pages through history with a stable cursor, no row twice, none skipped", async () => {
      const base = { range: "all" as const, view: "all" as const, tzOffsetMinutes: 0, limit: 2 };
      const seen: string[] = [];
      let cursor: { createdAt: Date; id: string } | undefined;
      for (let guard = 0; guard < 20; guard++) {
        const page = await report.getTeacherEarningsReport(t, { ...base, cursor }, now);
        seen.push(...page.history.rows.map((r) => r.id));
        if (!page.history.nextCursor) break;
        cursor = { createdAt: new Date(page.history.nextCursor.before), id: page.history.nextCursor.beforeId };
      }
      const all = await db.teacherLedgerEntry.count({ where: { teacherId: t } });
      expect(seen).toHaveLength(all);
      expect(new Set(seen).size).toBe(all);
    });

    it("teacher A never sees teacher B's rows, balances or totals", async () => {
      const q = { range: "all" as const, view: "all" as const, tzOffsetMinutes: 0, limit: 100 };
      const mine = await report.getTeacherEarningsReport(t, q, now);
      const bRows = await db.teacherLedgerEntry.findMany({ where: { teacherId: teacherB }, select: { id: true } });
      expect(bRows.length).toBeGreaterThan(0);
      const bIds = new Set(bRows.map((r) => r.id));
      expect(mine.history.rows.some((r) => bIds.has(r.id))).toBe(false);
      const theirs = await report.getTeacherEarningsReport(teacherB, q, now);
      expect(theirs.history.rows.some((r) => mine.history.rows.map((m) => m.id).includes(r.id))).toBe(false);
      expect(theirs.balances.totalEarned).not.toBe(mine.balances.totalEarned);
    });

    it("a monthly total equals the sum of that month's ledger rows", async () => {
      const month = await report.getEarningsSummary(t, 0, now);
      const b = report.periodBounds(now, 0);
      const rows = await db.teacherLedgerEntry.findMany({ where: { teacherId: t, kind: { not: "PAYOUT" }, createdAt: { gte: b.monthStart } } });
      expect(month.rollups.month.earned).toBe(rows.filter((r) => r.createdAt < new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))).reduce((n, r) => n + r.teacherAmount, 0));
    });
  });

  // ── the real settlement path ─────────────────────────────────────────────
  describe("settleClassSession writes the ledger in the same transaction", () => {
    /** A finished 60-minute class (10 coins/min, 600 held) with both parties present for `minutes`. */
    async function seedTaughtClass(teacherId: string, opts: { minutes: number; studentJoins?: boolean; teacherJoins?: boolean }) {
      const studentId = randomUUID();
      await seedUser(studentId, "STUDENT");
      await db.coinAccount.create({ data: { userId: studentId, balance: 0, heldBalance: 600 } });
      const start = hoursAgo(2);
      const end = new Date(start.getTime() + 3_600_000);
      const booking = await db.booking.create({
        data: { studentId, teacherId, type: "HOURLY", status: "CONFIRMED", amountPaid: 600, commissionPct: 30, commissionAmount: 180, teacherEarnings: 420 },
      });
      const session = await db.classSession.create({ data: { bookingId: booking.id, scheduledStart: start, scheduledEnd: end, status: "ONGOING" } });
      await db.sessionBilling.create({ data: { classSessionId: session.id, studentId, teacherId, heldCoins: 600, coinsPerMinute: 10, status: "HELD" } });
      const left = new Date(start.getTime() + opts.minutes * 60_000);
      const present = (userId: string, role: "TEACHER" | "STUDENT") =>
        db.liveParticipantSession.create({ data: { classSessionId: session.id, userId, role, identity: userId, joinedAt: start, leftAt: left } });
      if (opts.teacherJoins !== false) await present(teacherId, "TEACHER");
      if (opts.studentJoins !== false) await present(studentId, "STUDENT");
      return { studentId, bookingId: booking.id, sessionId: session.id, end };
    }

    it("a 30-minute class of 600 held charges 300 and records 210 for the teacher and 90 commission", async () => {
      const c = await seedTaughtClass(teacherA, { minutes: 30 });
      const out = await settlement.settleClassSession(c.sessionId, { endedAt: new Date(c.end.getTime() - 30 * 60_000) });
      expect(out).toMatchObject({ chargedCoins: 300, refundedCoins: 300, alreadySettled: false });

      const rows = await db.teacherLedgerEntry.findMany({ where: { classSessionId: c.sessionId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: "CLASS_EARNING", grossAmount: 300, commissionAmount: 90, teacherAmount: 210, commissionPct: 30, source: "SETTLEMENT" });

      // The booking snapshot and the ledger agree, and the student's coins moved once.
      const booking = await db.booking.findUniqueOrThrow({ where: { id: c.bookingId } });
      expect(booking).toMatchObject({ status: "COMPLETED", amountPaid: 300, commissionAmount: 90, teacherEarnings: 210 });
      const account = await db.coinAccount.findUniqueOrThrow({ where: { userId: c.studentId } });
      expect(account).toMatchObject({ balance: 300, heldBalance: 0, lifetimeSpent: 300 });
    });

    it("settling the same class again, even forced, never earns it twice", async () => {
      const c = await seedTaughtClass(teacherA, { minutes: 20 });
      const endedAt = new Date(c.end.getTime() - 40 * 60_000);
      await settlement.settleClassSession(c.sessionId, { endedAt });
      await settlement.settleClassSession(c.sessionId, { endedAt });
      await settlement.settleClassSession(c.sessionId, { endedAt, force: true });
      const rows = await db.teacherLedgerEntry.findMany({ where: { classSessionId: c.sessionId } });
      expect(rows.reduce((n, r) => n + r.teacherAmount, 0)).toBe(140); // 200 charged × 70%
      expect(rows.filter((r) => r.kind === "CLASS_EARNING")).toHaveLength(1);
    });

    it("concurrent settlements of one class (webhook plus sweeper) earn it once", async () => {
      const c = await seedTaughtClass(teacherA, { minutes: 60 });
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => settlement.settleClassSession(c.sessionId, { endedAt: c.end })));
      expect(results.every((r) => r.status === "fulfilled")).toBe(true);
      const rows = await db.teacherLedgerEntry.findMany({ where: { classSessionId: c.sessionId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ grossAmount: 600, teacherAmount: 420, commissionAmount: 180 });
    });

    it("a student no-show is charged in full and the teacher is paid for the held slot", async () => {
      const c = await seedTaughtClass(teacherA, { minutes: 60, studentJoins: false });
      await settlement.settleClassSession(c.sessionId, { endedAt: c.end });
      const rows = await db.teacherLedgerEntry.findMany({ where: { classSessionId: c.sessionId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ grossAmount: 600, teacherAmount: 420, commissionAmount: 180 });
    });

    it("a teacher no-show refunds the student and earns the teacher nothing", async () => {
      const c = await seedTaughtClass(teacherA, { minutes: 60, teacherJoins: false });
      await settlement.settleClassSession(c.sessionId, { endedAt: c.end });
      expect(await db.teacherLedgerEntry.count({ where: { classSessionId: c.sessionId } })).toBe(0);
      const account = await db.coinAccount.findUniqueOrThrow({ where: { userId: c.studentId } });
      expect(account).toMatchObject({ balance: 600, heldBalance: 0, lifetimeSpent: 0 });
    });
  });

  // ── reconciliation and admin totals ──────────────────────────────────────
  describe("reconciliation and platform totals", () => {
    it("backfills a settled, captured class exactly once, and skips refunded and uncaptured ones", async () => {
      const r = randomUUID();
      await seedUser(r, "TEACHER");
      const good = await seedClass({ teacherId: r, coins: 1000, billing: "SETTLED", session: "COMPLETED", capture: true });
      await seedClass({ teacherId: r, coins: 400, billing: "REFUNDED", session: "COMPLETED" });
      const uncaptured = await seedClass({ teacherId: r, coins: 600, billing: "SETTLED", session: "COMPLETED", capture: false });

      const dry = await recon.reconcileTeacherEarnings({ teacherId: r });
      expect(dry.mode).toBe("dry-run");
      expect(dry.earningsToCreate.map((e) => e.classSessionId)).toEqual([good.sessionId]);
      expect(dry.anomalies.map((a) => a.code)).toContain("CHARGE_WITHOUT_CAPTURE");
      expect(await db.teacherLedgerEntry.count({ where: { teacherId: r } })).toBe(0); // dry run wrote nothing

      const first = await recon.reconcileTeacherEarnings({ teacherId: r, apply: true });
      expect(first.applied.earnings).toBe(1);
      const second = await recon.reconcileTeacherEarnings({ teacherId: r, apply: true });
      expect(second.earningsToCreate).toHaveLength(0);
      expect(await db.teacherLedgerEntry.count({ where: { teacherId: r, kind: "CLASS_EARNING" } })).toBe(1);
      expect(await db.teacherLedgerEntry.count({ where: { classSessionId: uncaptured.sessionId } })).toBe(0);
    });

    it("overlapping reconciliation runs still create one row per class", async () => {
      const r = randomUUID();
      await seedUser(r, "TEACHER");
      await seedClass({ teacherId: r, coins: 800, billing: "SETTLED", session: "COMPLETED", capture: true });
      await Promise.all([1, 2, 3].map(() => recon.reconcileTeacherEarnings({ teacherId: r, apply: true })));
      expect(await db.teacherLedgerEntry.count({ where: { teacherId: r, kind: "CLASS_EARNING" } })).toBe(1);
    });

    it("records a historical payout in the ledger once", async () => {
      const r = randomUUID();
      await seedUser(r, "TEACHER");
      const p = await db.payout.create({ data: { teacherId: r, amount: 120, status: "PAID", periodStart: hoursAgo(500), periodEnd: hoursAgo(500), createdAt: hoursAgo(500) } });
      await recon.reconcileTeacherEarnings({ teacherId: r, apply: true });
      await recon.reconcileTeacherEarnings({ teacherId: r, apply: true });
      const rows = await db.teacherLedgerEntry.findMany({ where: { payoutId: p.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ teacherAmount: -120 });
    });

    it("platform totals reconcile with the ledger: only the uncaptured class is left unreconciled", async () => {
      await recon.reconcileTeacherEarnings({ apply: true });
      const f = await financials.getPlatformFinancials(now);
      const rows = await db.teacherLedgerEntry.findMany();
      expect(f.classMoney.gross).toBe(rows.reduce((n, r) => n + r.grossAmount, 0));
      expect(f.classMoney.commission).toBe(rows.reduce((n, r) => n + r.commissionAmount, 0));
      expect(f.classMoney.teacherEarned).toBe(rows.filter((r) => r.kind !== "PAYOUT").reduce((n, r) => n + r.teacherAmount, 0));
      expect(f.checks.splitDrift).toBe(0);
      expect(f.checks.payoutsVsLedger).toBe(0);
      // The one class that was charged but never captured (seeded above) is the
      // only thing left, and it is reported rather than silently credited.
      expect(f.checks.unreconciledClasses).toBe(1);
      expect(f.checks.unreconciledCoins).toBe(600);
      expect(f.checks.classChargeVsLedger).toBe(0);
    });
  });
});
