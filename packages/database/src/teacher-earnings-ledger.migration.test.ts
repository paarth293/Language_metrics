// Reads the teacher-earnings-ledger migration as a file; never opens a database.
// Guards the "additive only, no destructive migration, money stays exact" rules.
// The real constraints and trigger are exercised against Postgres by
// packages/live-classes/src/teacher-earnings.db.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(__dirname, "..", "prisma", "migrations", "20261209000200_teacher_earnings_ledger", "migration.sql"),
  "utf8",
);
const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

describe("teacher earnings ledger migration", () => {
  it("is additive: it touches no existing table's data or columns", () => {
    for (const forbidden of [/\bDROP\s+(TABLE|COLUMN)\b/i, /\bTRUNCATE\b/i, /\bDELETE\s+FROM\b/i, /\bUPDATE\s+"/i, /ALTER\s+COLUMN/i, /RENAME/i]) {
      expect(code).not.toMatch(forbidden);
    }
    // Only the new table is altered.
    const altered = [...code.matchAll(/ALTER TABLE\s+"(\w+)"/g)].map((m) => m[1]);
    expect(altered.length).toBeGreaterThan(0);
    expect(new Set(altered)).toEqual(new Set(["TeacherLedgerEntry"]));
  });

  it("stores money as whole integers, never floating point", () => {
    expect(code).not.toMatch(/DOUBLE PRECISION|\bREAL\b|\bFLOAT\b|DECIMAL|NUMERIC/i);
    for (const col of ["grossAmount", "commissionAmount", "teacherAmount"]) {
      expect(code).toMatch(new RegExp(`"${col}"\\s+INTEGER\\s+NOT NULL`));
    }
  });

  it("makes a duplicate write impossible, by key and by class", () => {
    expect(code).toMatch(/UNIQUE INDEX\s+"TeacherLedgerEntry_idempotencyKey_key"/);
    expect(code).toMatch(/UNIQUE INDEX\s+"TeacherLedgerEntry_one_earning_per_session"[\s\S]*?"classSessionId"[\s\S]*?WHERE[\s\S]*?CLASS_EARNING/);
  });

  it("makes the split exact: commission + teacher share = gross for every non-payout row", () => {
    expect(code).toMatch(/"TeacherLedgerEntry_split_check"[\s\S]*?"grossAmount" = "commissionAmount" \+ "teacherAmount"/);
    expect(code).toMatch(/"TeacherLedgerEntry_pct_check"[\s\S]*?BETWEEN 0 AND 100/);
    expect(code).toMatch(/"TeacherLedgerEntry_earning_positive_check"/);
  });

  it("is append-only: update and delete are refused by a trigger", () => {
    expect(code).toMatch(/BEFORE UPDATE OR DELETE ON "TeacherLedgerEntry"/);
    expect(code).toMatch(/RAISE EXCEPTION/);
  });

  it("never lets a class, booking, payout or teacher be deleted out from under a ledger row", () => {
    const fks = [...code.matchAll(/FOREIGN KEY[^;]*?ON DELETE (RESTRICT|CASCADE|SET NULL|SET DEFAULT|NO ACTION)/g)].map((m) => m[1]);
    expect(fks.length).toBeGreaterThanOrEqual(5);
    expect(fks.every((rule) => rule === "RESTRICT")).toBe(true);
  });
});
