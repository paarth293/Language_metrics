import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ client: null as unknown, neverPaid: vi.fn(async () => false) }));

vi.mock("@repo/database", () => ({
  db: { $transaction: (fn: (tx: unknown) => unknown) => fn(hoisted.client) },
}));
vi.mock("./settlement", () => ({ bookingWasNeverPaid: hoisted.neverPaid }));

import { planSession, reconcileTeacherEarnings, type SessionFacts } from "./earnings-reconciliation";

const settledAt = new Date("2026-02-01T10:00:00Z");

function facts(over: Partial<SessionFacts> = {}): SessionFacts {
  return {
    classSessionId: "s1",
    bookingId: "b1",
    teacherId: "t1",
    studentId: "stu1",
    endedAt: settledAt,
    booking: { status: "COMPLETED", amountPaid: 1000, commissionPct: 30, commissionAmount: 300, teacherEarnings: 700 },
    billing: { status: "SETTLED", chargedCoins: 1000, settledAt },
    ledger: { rows: 0, gross: 0, commission: 0, teacher: 0, otherTeacherIds: [] },
    capture: { amount: -1000, userId: "stu1" },
    legacyPaid: null,
    ...over,
  };
}

describe("planSession: only evidence earns", () => {
  it("a settled, captured class with no ledger row is recorded at 30/70", () => {
    const plan = planSession(facts());
    expect(plan.earning).toMatchObject({ chargedCoins: 1000, commission: 300, teacher: 700, settledAt, basis: "billing-capture" });
    expect(plan.anomalies).toEqual([]);
  });

  it("a class already on the ledger is left alone (exactly once)", () => {
    const plan = planSession(facts({ ledger: { rows: 1, gross: 1000, commission: 300, teacher: 700, otherTeacherIds: [] } }));
    expect(plan.earning).toBeUndefined();
    expect(plan.adjustment).toBeUndefined();
  });

  it("a refunded class (teacher no-show) earns nothing", () => {
    const plan = planSession(facts({ billing: { status: "REFUNDED", chargedCoins: 0, settledAt }, capture: null }));
    expect(plan.earning).toBeUndefined();
  });

  it("billing that claims a charge with no SPEND on record is not credited and is reported", () => {
    const plan = planSession(facts({ capture: null }));
    expect(plan.earning).toBeUndefined();
    expect(plan.anomalies.map((a) => a.code)).toContain("CHARGE_WITHOUT_CAPTURE");
  });

  it("a SPEND from another student or another amount is not credited", () => {
    expect(planSession(facts({ capture: { amount: -1000, userId: "someone-else" } })).earning).toBeUndefined();
    expect(planSession(facts({ capture: { amount: -400, userId: "stu1" } })).anomalies.map((a) => a.code)).toContain("CAPTURE_MISMATCH");
  });

  it("a COMPLETED session whose coins are still HELD is not credited", () => {
    const plan = planSession(facts({ billing: { status: "HELD", chargedCoins: 0, settledAt: null }, capture: null }));
    expect(plan.earning).toBeUndefined();
    expect(plan.anomalies.map((a) => a.code)).toContain("COMPLETED_BUT_HELD");
  });

  it("a failed settlement is flagged, not credited", () => {
    const plan = planSession(facts({ billing: { status: "FAILED", chargedCoins: 0, settledAt }, capture: null }));
    expect(plan.earning).toBeUndefined();
    expect(plan.anomalies.map((a) => a.code)).toContain("SETTLEMENT_FAILED");
  });

  it("legacy class (no billing row) is credited only if it was paid at booking time", () => {
    const legacy = { billing: null, capture: null };
    expect(planSession(facts({ ...legacy, legacyPaid: true })).earning).toMatchObject({ chargedCoins: 1000, basis: "legacy-spend" });
    const unpaid = planSession(facts({ ...legacy, legacyPaid: false }));
    expect(unpaid.earning).toBeUndefined();
    expect(unpaid.anomalies.map((a) => a.code)).toContain("LEGACY_UNPAID");
  });

  it("keeps the booked commission but reports a non-30% rate", () => {
    const plan = planSession(facts({ booking: { status: "COMPLETED", amountPaid: 1000, commissionPct: 20, commissionAmount: 200, teacherEarnings: 800 } }));
    expect(plan.earning).toMatchObject({ commissionPct: 20, commission: 200, teacher: 800 });
    expect(plan.anomalies.map((a) => a.code)).toContain("NON_STANDARD_COMMISSION");
  });

  it("reports a booking snapshot that disagrees with what was charged", () => {
    const plan = planSession(facts({ booking: { status: "COMPLETED", amountPaid: 1000, commissionPct: 30, commissionAmount: 100, teacherEarnings: 900 } }));
    expect(plan.anomalies.map((a) => a.code)).toContain("BOOKING_SNAPSHOT_MISMATCH");
    // The ledger is still computed from the charge, not the bad snapshot.
    expect(plan.earning).toMatchObject({ commission: 300, teacher: 700 });
  });

  it("a ledger that disagrees with the charge is proposed as an adjustment, never overwritten", () => {
    const plan = planSession(facts({ ledger: { rows: 1, gross: 500, commission: 150, teacher: 350, otherTeacherIds: [] } }));
    expect(plan.earning).toBeUndefined();
    expect(plan.adjustment).toMatchObject({ ledgerGross: 500, expectedGross: 1000 });
  });

  it("flags ledger rows that belong to a different teacher than the booking's", () => {
    const plan = planSession(facts({ ledger: { rows: 1, gross: 1000, commission: 300, teacher: 700, otherTeacherIds: ["t2"] } }));
    expect(plan.anomalies.map((a) => a.code)).toContain("WRONG_TEACHER_IN_LEDGER");
  });

  it("flags a completed session whose booking never completed", () => {
    const plan = planSession(facts({ booking: { status: "CONFIRMED", amountPaid: 1000, commissionPct: 30, commissionAmount: 300, teacherEarnings: 700 } }));
    expect(plan.anomalies.map((a) => a.code)).toContain("BOOKING_STATUS_MISMATCH");
  });
});

// ── A whole run against an in-memory database ──────────────────────────────

type Entry = { id: string; teacherId: string; kind: string; classSessionId: string | null; payoutId: string | null; grossAmount: number; commissionAmount: number; teacherAmount: number; idempotencyKey: string; createdAt: Date; availableAt: Date | null; commissionPct: number; bookingId: string | null };

function fakeDatabase(opts: { sessions: unknown[]; captures?: unknown[]; payouts?: unknown[]; upcoming?: unknown[]; payments?: unknown[]; credits?: unknown[]; tableMissing?: boolean }) {
  const ledger: Entry[] = [];
  let n = 0;
  const writes = { bookingUpdates: 0 };
  const client = {
    $transaction: (fn: (tx: unknown) => unknown) => fn(client),
    $queryRaw: vi.fn(async () => [{ t: opts.tableMissing ? null : '"TeacherLedgerEntry"' }]),
    classSession: {
      findMany: vi.fn(async (args: { where: { status: string | { in: string[] } }; cursor?: unknown }) => {
        if (typeof args.where.status === "string") return args.cursor ? [] : opts.sessions;
        return opts.upcoming ?? [];
      }),
    },
    teacherLedgerEntry: {
      findMany: vi.fn(async ({ where }: { where: { classSessionId?: string | { in: string[] }; payoutId?: { in: string[] }; kind?: unknown } }) => {
        if (where.classSessionId) {
          const wanted = typeof where.classSessionId === "string" ? [where.classSessionId] : where.classSessionId.in;
          return ledger.filter((e) => wanted.includes(e.classSessionId!) && e.kind !== "PAYOUT");
        }
        if (where.payoutId) return ledger.filter((e) => e.kind === "PAYOUT" && where.payoutId!.in.includes(e.payoutId!));
        return [];
      }),
      createMany: vi.fn(async ({ data, skipDuplicates }: { data: Partial<Entry>[]; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const d of data) {
          if (ledger.some((e) => e.idempotencyKey === d.idempotencyKey)) {
            if (skipDuplicates) continue;
            throw new Error("duplicate key");
          }
          ledger.push({ id: `e${++n}`, bookingId: null, classSessionId: null, payoutId: null, grossAmount: 0, commissionAmount: 0, commissionPct: 0, availableAt: null, createdAt: new Date(), ...d } as Entry);
          count++;
        }
        return { count };
      }),
    },
    coinTransaction: {
      findMany: vi.fn(async ({ where }: { where: { idempotencyKey: { in: string[] } } }) => {
        const all = [...(opts.captures ?? []), ...(opts.credits ?? [])] as { idempotencyKey: string }[];
        return all.filter((c) => where.idempotencyKey.in.includes(c.idempotencyKey));
      }),
    },
    payout: { findMany: vi.fn(async () => opts.payouts ?? []) },
    payment: { findMany: vi.fn(async () => opts.payments ?? []) },
    booking: { updateMany: vi.fn(async () => (writes.bookingUpdates++, { count: 1 })) },
  };
  hoisted.client = client;
  return { client: client as never, fake: client, ledger, writes };
}

const session = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  bookingId: `b-${id}`,
  actualEnd: settledAt,
  scheduledEnd: settledAt,
  booking: { teacherId: "t1", studentId: "stu1", status: "COMPLETED", amountPaid: 1000, commissionPct: 30, commissionAmount: 300, teacherEarnings: 700, createdAt: settledAt },
  billing: { status: "SETTLED", chargedCoins: 1000, settledAt },
  ...over,
});
const capture = (id: string, amount = -1000) => ({ idempotencyKey: `settle:${id}:spend`, amount, userId: "stu1" });

beforeEach(() => hoisted.neverPaid.mockResolvedValue(false));

describe("reconcileTeacherEarnings", () => {
  it("dry run reports exactly what would change and writes nothing", async () => {
    const dbf = fakeDatabase({ sessions: [session("s1"), session("s2", { billing: { status: "REFUNDED", chargedCoins: 0, settledAt } })], captures: [capture("s1")] });
    const report = await reconcileTeacherEarnings({}, dbf.client);
    expect(report.mode).toBe("dry-run");
    expect(report.earningsToCreate.map((e) => e.classSessionId)).toEqual(["s1"]);
    expect(report.totals).toEqual({ gross: 1000, commission: 300, teacher: 700 });
    expect(dbf.ledger).toHaveLength(0);
    expect(dbf.fake.teacherLedgerEntry.createMany).not.toHaveBeenCalled();
  });

  it("apply records the missing earning once; a second run plans nothing", async () => {
    const dbf = fakeDatabase({ sessions: [session("s1")], captures: [capture("s1")] });
    const first = await reconcileTeacherEarnings({ apply: true }, dbf.client);
    expect(first.applied.earnings).toBe(1);
    expect(dbf.ledger).toHaveLength(1);
    expect(dbf.ledger[0]).toMatchObject({ kind: "CLASS_EARNING", grossAmount: 1000, commissionAmount: 300, teacherAmount: 700, createdAt: settledAt });

    const second = await reconcileTeacherEarnings({ apply: true }, dbf.client);
    expect(second.earningsToCreate).toHaveLength(0);
    expect(second.applied.earnings).toBe(0);
    expect(dbf.ledger).toHaveLength(1);
  });

  it("two overlapping apply runs still create one row", async () => {
    const dbf = fakeDatabase({ sessions: [session("s1")], captures: [capture("s1")] });
    await Promise.all([reconcileTeacherEarnings({ apply: true }, dbf.client), reconcileTeacherEarnings({ apply: true }, dbf.client)]);
    expect(dbf.ledger.filter((e) => e.kind === "CLASS_EARNING")).toHaveLength(1);
  });

  it("records historical payouts as ledger debits, skips failed ones, and is idempotent", async () => {
    const dbf = fakeDatabase({
      sessions: [],
      payouts: [{ id: "p1", teacherId: "t1", amount: 250, status: "PAID", createdAt: new Date("2026-01-05T00:00:00Z") }],
    });
    const first = await reconcileTeacherEarnings({ apply: true }, dbf.client);
    expect(first.applied.payouts).toBe(1);
    expect(dbf.ledger[0]).toMatchObject({ kind: "PAYOUT", teacherAmount: -250, payoutId: "p1", createdAt: new Date("2026-01-05T00:00:00Z") });
    const second = await reconcileTeacherEarnings({ apply: true }, dbf.client);
    expect(second.payoutsToRecord).toHaveLength(0);
    expect(dbf.ledger).toHaveLength(1);
  });

  it("refuses to apply before the ledger table exists, but a dry run still reports", async () => {
    const dbf = fakeDatabase({ sessions: [session("s1")], captures: [capture("s1")], tableMissing: true });
    await expect(reconcileTeacherEarnings({ apply: true }, dbf.client)).rejects.toThrow(/migration/);
    const dry = await reconcileTeacherEarnings({}, dbf.client);
    expect(dry.ledgerTableMissing).toBe(true);
    expect(dry.earningsToCreate).toHaveLength(1);
  });

  it("adjusts a disagreeing ledger only when asked", async () => {
    const make = () => {
      const dbf = fakeDatabase({ sessions: [session("s1")], captures: [capture("s1")] });
      dbf.ledger.push({ id: "e0", teacherId: "t1", kind: "CLASS_EARNING", classSessionId: "s1", bookingId: "b-s1", payoutId: null, grossAmount: 500, commissionAmount: 150, teacherAmount: 350, idempotencyKey: "earning:s1", createdAt: settledAt, availableAt: settledAt, commissionPct: 30 });
      return dbf;
    };
    const plain = make();
    const a = await reconcileTeacherEarnings({ apply: true }, plain.client);
    expect(a.adjustments).toHaveLength(1);
    expect(plain.ledger).toHaveLength(1); // proposed, not applied

    const asked = make();
    const b = await reconcileTeacherEarnings({ apply: true, adjustMismatches: true }, asked.client);
    expect(b.applied.adjustments).toBe(1);
    expect(asked.ledger.reduce((n, e) => n + e.teacherAmount, 0)).toBe(700);
  });

  it("summarises upcoming classes at the booked and the platform commission", async () => {
    const upcoming = [
      { id: "u1", booking: { id: "ub1", teacherId: "t1", status: "CONFIRMED", amountPaid: 1000, commissionPct: 20, teacherEarnings: 800 }, billing: { status: "HELD", heldCoins: 1000 } },
      { id: "u2", booking: { id: "ub2", teacherId: "t1", status: "CONFIRMED", amountPaid: 500, commissionPct: 30, teacherEarnings: 350 }, billing: { status: "HELD", heldCoins: 500 } },
      { id: "u3", booking: { id: "ub3", teacherId: "t1", status: "CONFIRMED", amountPaid: 300, commissionPct: 30, teacherEarnings: 210 }, billing: null },
    ];
    const dbf = fakeDatabase({ sessions: [], upcoming });
    const r = await reconcileTeacherEarnings({}, dbf.client);
    expect(r.upcoming).toMatchObject({ classes: 2, heldCoins: 1500, expectedTeacherAtBooked: 1150, expectedTeacherAtPlatformRate: 1050, withoutHold: 1 });
    expect(r.unsettledCommissionRestates).toEqual([expect.objectContaining({ bookingId: "ub1", fromPct: 20, toPct: 30, teacherFrom: 800, teacherTo: 700 })]);
    expect(r.anomalies.map((a) => a.code)).toContain("UPCOMING_WITHOUT_HOLD");
    expect(dbf.writes.bookingUpdates).toBe(0);
  });

  it("restates upcoming commissions only with the explicit flag", async () => {
    const upcoming = [{ id: "u1", booking: { id: "ub1", teacherId: "t1", status: "CONFIRMED", amountPaid: 1000, commissionPct: 20, teacherEarnings: 800 }, billing: { status: "HELD", heldCoins: 1000 } }];
    const dbf = fakeDatabase({ sessions: [], upcoming });
    await reconcileTeacherEarnings({ apply: true }, dbf.client);
    expect(dbf.writes.bookingUpdates).toBe(0);
    await reconcileTeacherEarnings({ apply: true, restateUnsettledCommission: true }, dbf.client);
    expect(dbf.writes.bookingUpdates).toBe(1);
    expect(dbf.fake.booking.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "ub1", commissionPct: 20, status: { in: ["PENDING", "CONFIRMED"] } },
      data: { commissionPct: 30, commissionAmount: 300, teacherEarnings: 700 },
    }));
  });

  it("restating upcoming bookings works before the ledger table exists, and writes no ledger rows", async () => {
    const upcoming = [{ id: "u1", booking: { id: "ub1", teacherId: "t1", status: "CONFIRMED", amountPaid: 300, commissionPct: 20, teacherEarnings: 240 }, billing: { status: "HELD", heldCoins: 300 } }];
    const dbf = fakeDatabase({ sessions: [], upcoming, tableMissing: true });
    const r = await reconcileTeacherEarnings({ apply: true, restateUnsettledCommission: true }, dbf.client);
    expect(r.applied.restates).toBe(1);
    expect(dbf.fake.booking.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { commissionPct: 30, commissionAmount: 90, teacherEarnings: 210 },
    }));
    expect(dbf.fake.teacherLedgerEntry.createMany).not.toHaveBeenCalled();
  });

  it("flags a successful coin purchase that never credited coins", async () => {
    const dbf = fakeDatabase({ sessions: [], payments: [{ gatewayOrderId: "o1", userId: "u" }, { gatewayOrderId: "o2", userId: "u" }], credits: [{ idempotencyKey: "cashfree:o1" }] });
    const r = await reconcileTeacherEarnings({}, dbf.client);
    expect(r.anomalies.filter((a) => a.code === "PURCHASE_WITHOUT_CREDIT")).toHaveLength(1);
  });
});
