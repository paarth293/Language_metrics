import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({ db: {} }));

import { teacherEarningReleaseAt } from "@repo/api-contracts";
import {
  reverseClassEarning,
  summarizeLedger,
  syncClassEarning,
  canTransitionPayout,
  returnFailedPayout,
  type LedgerRowForSummary,
} from "./teacher-earnings";

type Row = {
  id: string;
  teacherId: string;
  kind: "CLASS_EARNING" | "REVERSAL" | "ADJUSTMENT" | "PAYOUT";
  bookingId: string | null;
  classSessionId: string | null;
  payoutId?: string | null;
  reversesEntryId: string | null;
  grossAmount: number;
  commissionPct: number;
  commissionAmount: number;
  teacherAmount: number;
  availableAt: Date | null;
  idempotencyKey: string;
  source: string;
  note: string | null;
  createdAt: Date;
};

/**
 * An in-memory TeacherLedgerEntry table that enforces what the migration
 * enforces: a unique idempotencyKey, one CLASS_EARNING per session, and the
 * gross = commission + teacher check. `createMany({ skipDuplicates })` skips a
 * conflicting row like `ON CONFLICT DO NOTHING`; a plain violation throws.
 */
function fakeLedger() {
  const rows: Row[] = [];
  let n = 0;
  const violates = (r: Omit<Row, "id" | "createdAt">) => {
    if (rows.some((x) => x.idempotencyKey === r.idempotencyKey)) return "unique idempotencyKey";
    if (r.kind === "CLASS_EARNING" && rows.some((x) => x.kind === "CLASS_EARNING" && x.classSessionId === r.classSessionId)) {
      return "one earning per session";
    }
    if (r.kind === "PAYOUT") {
      if (r.grossAmount !== 0 || r.commissionAmount !== 0 || r.teacherAmount === 0) return "payout check";
    } else if (r.grossAmount !== r.commissionAmount + r.teacherAmount) return "split check";
    return null;
  };
  const insert = (d: Partial<Row> & Pick<Row, "teacherId" | "kind" | "teacherAmount" | "idempotencyKey" | "source">) => {
    const row: Row = {
      bookingId: null,
      classSessionId: null,
      payoutId: null,
      reversesEntryId: null,
      grossAmount: 0,
      commissionPct: 0,
      commissionAmount: 0,
      availableAt: null,
      note: null,
      ...d,
      id: `entry-${++n}`,
      createdAt: new Date(2026, 0, 1, 0, 0, n),
    };
    const why = violates(row);
    return { row, why };
  };
  const tx = {
    $queryRaw: vi.fn(async () => []),
    teacherLedgerEntry: {
      findMany: vi.fn(async ({ where }: { where: { classSessionId: string; kind: { in: string[] } } }) =>
        rows.filter((r) => r.classSessionId === where.classSessionId && where.kind.in.includes(r.kind))
      ),
      findUnique: vi.fn(async ({ where }: { where: { idempotencyKey: string } }) => rows.find((r) => r.idempotencyKey === where.idempotencyKey) ?? null),
      createMany: vi.fn(async ({ data, skipDuplicates }: { data: Parameters<typeof insert>[0][]; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const d of data) {
          const { row, why } = insert(d);
          if (why) {
            if (skipDuplicates) continue;
            throw new Error(`violates ${why}`);
          }
          rows.push(row);
          count++;
        }
        return { count };
      }),
    },
  };
  return { rows, tx: tx as never };
}

const base = { teacherId: "t1", bookingId: "b1", classSessionId: "s1", commissionPct: 30, source: "SETTLEMENT" as const };
const settledAt = new Date("2026-03-01T10:00:00Z");

let ledger: ReturnType<typeof fakeLedger>;
beforeEach(() => {
  ledger = fakeLedger();
});

describe("syncClassEarning", () => {
  it("student pays ₹1,000: one row, gross 1000, commission 300, teacher 700", async () => {
    const res = await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    expect(res).toEqual({ action: "created", teacherAmount: 700, delta: 700 });
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({
      kind: "CLASS_EARNING",
      grossAmount: 1000,
      commissionPct: 30,
      commissionAmount: 300,
      teacherAmount: 700,
      idempotencyKey: "earning:s1",
    });
  });

  it("student pays ₹500: commission 150, teacher 350", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 500, settledAt });
    expect(ledger.rows[0]).toMatchObject({ grossAmount: 500, commissionAmount: 150, teacherAmount: 350 });
  });

  it("the earning is available for an admin to pay the moment the class settles (no automatic hold)", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    expect(ledger.rows[0]!.availableAt).toEqual(teacherEarningReleaseAt(settledAt));
    expect(ledger.rows[0]!.availableAt!.getTime()).toBe(settledAt.getTime());
  });

  it("a payment that charged nothing (failed, refunded, no-show) creates no earning", async () => {
    const res = await syncClassEarning(ledger.tx, { ...base, chargedCoins: 0, settledAt });
    expect(res.action).toBe("unchanged");
    expect(ledger.rows).toHaveLength(0);
  });

  it("running the same settlement twice does not duplicate (retried webhook)", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    const again = await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    expect(again.action).toBe("unchanged");
    expect(ledger.rows).toHaveLength(1);
  });

  it("concurrent settlements of one class create exactly one earning", async () => {
    // Both callers read an empty ledger before either writes, as without the
    // session lock; the unique key is what stops the second.
    const calls = await Promise.all(
      Array.from({ length: 8 }, () => syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt }))
    );
    expect(ledger.rows.filter((r) => r.kind === "CLASS_EARNING")).toHaveLength(1);
    expect(calls.filter((c) => c.action === "created")).toHaveLength(1);
  });

  it("takes the session row lock before reading", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    const tx = ledger.tx as unknown as { $queryRaw: { mock: { invocationCallOrder: number[] } }; teacherLedgerEntry: { findMany: { mock: { invocationCallOrder: number[] } } } };
    expect(tx.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(tx.teacherLedgerEntry.findMany.mock.invocationCallOrder[0]!);
  });

  it("a re-settle for less writes a REVERSAL for the difference and keeps the original row", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    const res = await syncClassEarning(ledger.tx, { ...base, chargedCoins: 400, settledAt });
    expect(res.action).toBe("reversed");
    expect(ledger.rows).toHaveLength(2);
    expect(ledger.rows[0]).toMatchObject({ kind: "CLASS_EARNING", teacherAmount: 700 });
    expect(ledger.rows[1]).toMatchObject({
      kind: "REVERSAL",
      reversesEntryId: ledger.rows[0]!.id,
      grossAmount: -600,
      commissionAmount: -180,
      teacherAmount: -420,
      availableAt: ledger.rows[0]!.availableAt,
    });
    // Net is exactly what a 400-coin class earns: 400 * 70%.
    expect(ledger.rows.reduce((s, r) => s + r.teacherAmount, 0)).toBe(280);
  });

  it("a re-settle for more writes an ADJUSTMENT", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 500, settledAt });
    const res = await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    expect(res.action).toBe("adjusted");
    expect(ledger.rows[1]).toMatchObject({ kind: "ADJUSTMENT", grossAmount: 500, commissionAmount: 150, teacherAmount: 350 });
  });

  it("clearing a class (target 0) reverses everything without deleting anything", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 0, settledAt });
    expect(ledger.rows).toHaveLength(2);
    expect(ledger.rows.reduce((s, r) => s + r.teacherAmount, 0)).toBe(0);
    expect(ledger.rows.reduce((s, r) => s + r.commissionAmount, 0)).toBe(0);
  });

  it("the class keeps the commission percentage it was first earned at", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, commissionPct: 20, settledAt });
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 500, commissionPct: 30, settledAt });
    // Re-priced at the original 20%, not today's 30%.
    expect(ledger.rows.reduce((s, r) => s + r.teacherAmount, 0)).toBe(400);
  });

  it("A -> B -> A transitions stay distinct and idempotent", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 400, settledAt });
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    expect(ledger.rows).toHaveLength(3);
    expect(ledger.rows.reduce((s, r) => s + r.teacherAmount, 0)).toBe(700);
  });

  it("rejects fractional or negative amounts", async () => {
    await expect(syncClassEarning(ledger.tx, { ...base, chargedCoins: 10.5 })).rejects.toThrow(RangeError);
    await expect(syncClassEarning(ledger.tx, { ...base, chargedCoins: -1 })).rejects.toThrow(RangeError);
  });
});

describe("reverseClassEarning", () => {
  it("a full refund reverses the teacher's share and the platform's commission", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    const res = await reverseClassEarning(ledger.tx, { classSessionId: "s1", refundedCoins: 1000, source: "ADMIN" });
    expect(res).toMatchObject({ action: "reversed", teacherAmount: 0, delta: -700 });
    expect(ledger.rows.reduce((s, r) => s + r.commissionAmount, 0)).toBe(0);
  });

  it("a partial refund of half reverses half of each share", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 1000, settledAt });
    await reverseClassEarning(ledger.tx, { classSessionId: "s1", refundedCoins: 500, source: "ADMIN" });
    expect(ledger.rows.reduce((s, r) => s + r.teacherAmount, 0)).toBe(350);
    expect(ledger.rows.reduce((s, r) => s + r.commissionAmount, 0)).toBe(150);
    expect(ledger.rows.reduce((s, r) => s + r.grossAmount, 0)).toBe(500);
  });

  it("cannot reverse more than the class earned, or a class that earned nothing", async () => {
    await syncClassEarning(ledger.tx, { ...base, chargedCoins: 100, settledAt });
    await expect(reverseClassEarning(ledger.tx, { classSessionId: "s1", refundedCoins: 101, source: "ADMIN" })).rejects.toThrow(RangeError);
    await expect(reverseClassEarning(ledger.tx, { classSessionId: "nope", refundedCoins: 1, source: "ADMIN" })).rejects.toThrow(/no recorded earning/);
  });
});

describe("returnFailedPayout", () => {
  const payout = { id: "p1", teacherId: "t1", amount: 250 };
  const debit = (l: ReturnType<typeof fakeLedger>) =>
    (l.tx as unknown as { teacherLedgerEntry: { createMany: (a: unknown) => Promise<unknown> } }).teacherLedgerEntry.createMany({
      data: [{ teacherId: "t1", kind: "PAYOUT", payoutId: "p1", teacherAmount: -250, idempotencyKey: "payout:p1", source: "ADMIN" }],
    });

  it("credits a debited payout back exactly once", async () => {
    await debit(ledger);
    expect(await returnFailedPayout(ledger.tx, payout)).toBe(true);
    expect(await returnFailedPayout(ledger.tx, payout)).toBe(false);
    expect(ledger.rows).toHaveLength(2);
    expect(ledger.rows[1]).toMatchObject({ kind: "PAYOUT", teacherAmount: 250, idempotencyKey: "payout-failed:p1" });
    expect(ledger.rows.reduce((n, r) => n + r.teacherAmount, 0)).toBe(0);
  });

  it("returns nothing for a payout that was never debited (it predates the ledger)", async () => {
    expect(await returnFailedPayout(ledger.tx, payout)).toBe(false);
    expect(ledger.rows).toHaveLength(0);
  });
});

describe("canTransitionPayout", () => {
  it("allows the real lifecycle", () => {
    expect(canTransitionPayout("PENDING", "PROCESSING")).toBe(true);
    expect(canTransitionPayout("PENDING", "PAID")).toBe(true);
    expect(canTransitionPayout("PROCESSING", "PAID")).toBe(true);
    expect(canTransitionPayout("PAID", "FAILED")).toBe(true);
  });
  it("never resurrects a failed payout or walks a payout backwards", () => {
    expect(canTransitionPayout("FAILED", "PAID")).toBe(false);
    expect(canTransitionPayout("FAILED", "PENDING")).toBe(false);
    expect(canTransitionPayout("PAID", "PENDING")).toBe(false);
    expect(canTransitionPayout("PAID", "PROCESSING")).toBe(false);
    expect(canTransitionPayout("PROCESSING", "PENDING")).toBe(false);
  });
  it("treats a repeat of the same status as harmless", () => {
    expect(canTransitionPayout("PAID", "PAID")).toBe(true);
    expect(canTransitionPayout("FAILED", "FAILED")).toBe(true);
  });
});

describe("summarizeLedger: what each balance means", () => {
  const now = new Date("2026-03-10T00:00:00Z");
  const hours = (h: number) => new Date(now.getTime() + h * 3_600_000);
  const earning = (teacher: number, availableAt: Date): LedgerRowForSummary => {
    const commission = Math.round((teacher / 70) * 30);
    return { kind: "CLASS_EARNING", grossAmount: teacher + commission, commissionAmount: commission, teacherAmount: teacher, availableAt };
  };

  it("an upcoming/just-settled class is pending, not withdrawable", () => {
    const s = summarizeLedger([earning(700, hours(24))], now);
    expect(s).toMatchObject({ totalEarned: 700, pending: 700, available: 0, paidOut: 0 });
  });

  it("once the hold passes the money becomes available", () => {
    const s = summarizeLedger([earning(700, hours(-1))], now);
    expect(s).toMatchObject({ totalEarned: 700, pending: 0, available: 700 });
  });

  it("payouts reduce what is available and are counted as paid out", () => {
    const rows: LedgerRowForSummary[] = [
      earning(700, hours(-48)),
      earning(350, hours(-2)),
      { kind: "PAYOUT", grossAmount: 0, commissionAmount: 0, teacherAmount: -600, availableAt: null },
    ];
    expect(summarizeLedger(rows, now)).toMatchObject({ totalEarned: 1050, paidOut: 600, available: 450, overpaid: 0 });
  });

  it("a failed payout returns to the balance", () => {
    const rows: LedgerRowForSummary[] = [
      earning(700, hours(-48)),
      { kind: "PAYOUT", grossAmount: 0, commissionAmount: 0, teacherAmount: -700, availableAt: null },
      { kind: "PAYOUT", grossAmount: 0, commissionAmount: 0, teacherAmount: 700, availableAt: null },
    ];
    expect(summarizeLedger(rows, now)).toMatchObject({ paidOut: 0, available: 700 });
  });

  it("a reversal of a pending earning nets out of pending, not out of available", () => {
    const held = hours(10);
    const rows: LedgerRowForSummary[] = [
      earning(700, held),
      { kind: "REVERSAL", grossAmount: -1000, commissionAmount: -300, teacherAmount: -700, availableAt: held },
    ];
    expect(summarizeLedger(rows, now)).toMatchObject({ totalEarned: 0, pending: 0, available: 0, overpaid: 0 });
  });

  it("reports an overpayment instead of hiding it", () => {
    const rows: LedgerRowForSummary[] = [
      earning(700, hours(-48)),
      { kind: "PAYOUT", grossAmount: 0, commissionAmount: 0, teacherAmount: -700, availableAt: null },
      { kind: "REVERSAL", grossAmount: -500, commissionAmount: -150, teacherAmount: -350, availableAt: hours(-48) },
    ];
    expect(summarizeLedger(rows, now)).toMatchObject({ available: 0, overpaid: 350 });
  });

  it("commission and gross totals reconcile with teacher totals", () => {
    const s = summarizeLedger([earning(700, hours(-5)), earning(350, hours(5))], now);
    expect(s.gross).toBe(s.commission + s.totalEarned);
    expect(s.commission).toBe(450);
  });
});
