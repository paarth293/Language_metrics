// Reads the teacher payouts / payment details migration as a file; never opens a database.
// Guards "additive only, nothing destroyed, money and secrets handled safely".
// The constraints and triggers are exercised against Postgres by
// packages/live-classes/src/payout-workflow.db.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(__dirname, "..", "prisma", "migrations", "20261209000300_teacher_payouts_and_payment_details", "migration.sql"),
  "utf8",
);
const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

describe("teacher payouts and payment details migration", () => {
  it("is additive: nothing is dropped, rewritten or deleted", () => {
    for (const forbidden of [/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i, /\bTRUNCATE\b/i, /\bDELETE\s+FROM\b/i, /\bUPDATE\s+"/i, /ALTER\s+COLUMN/i, /RENAME/i, /DROP\s+CONSTRAINT/i]) {
      expect(code).not.toMatch(forbidden);
    }
  });

  it("changes existing tables only by adding nullable columns and a status value", () => {
    const addColumns = code.match(/ALTER TABLE "Payout" ADD COLUMN[^;]*;/)?.[0] ?? "";
    expect(addColumns).not.toBe("");
    // Every column added to the live Payout table must be nullable, so existing rows stay valid.
    for (const line of addColumns.split("\n")) expect(line).not.toMatch(/NOT NULL/i);
    expect(code).toMatch(/ALTER TYPE "PayoutStatus" ADD VALUE 'CANCELLED'/);
  });

  it("never stores an account number or UPI id in clear text", () => {
    expect(code).toMatch(/"accountNumberEnc"\s+TEXT/);
    expect(code).toMatch(/"upiIdEnc"\s+TEXT/);
    expect(code).not.toMatch(/"accountNumber"\s/);
    expect(code).not.toMatch(/"upiId"\s/);
    // Only the last four digits and a masked UPI id are kept readable.
    expect(code).toMatch(/"accountNumberLast4"/);
    expect(code).toMatch(/"upiIdMasked"/);
  });

  it("makes a duplicate or half-finished payout impossible at the database", () => {
    expect(code).toMatch(/UNIQUE INDEX "Payout_idempotencyKey_key"/);
    expect(code).toMatch(/UNIQUE INDEX "Payout_payoutReference_key"/);
    expect(code).toMatch(/UNIQUE INDEX "Payout_receiptNumber_key"/);
    // One UTR, one paid payout.
    expect(code).toMatch(/UNIQUE INDEX "Payout_paid_utr_key"[\s\S]*?WHERE "status" = 'PAID'/);
    // PAID needs a UTR, a time and the admin who confirmed it; FAILED needs a reason.
    expect(code).toMatch(/"Payout_manual_paid_check"[\s\S]*?"paidAt" IS NOT NULL[\s\S]*?"confirmedById" IS NOT NULL[\s\S]*?"transactionRef" IS NOT NULL/);
    expect(code).toMatch(/"Payout_manual_failed_check"[\s\S]*?"failureReason" IS NOT NULL/);
  });

  it("only verified details carry who verified them, and a rejection carries a reason", () => {
    expect(code).toMatch(/"TeacherPaymentDetails_verified_check"[\s\S]*?"verifiedAt" IS NOT NULL[\s\S]*?"verifiedById" IS NOT NULL/);
    expect(code).toMatch(/"TeacherPaymentDetails_rejected_check"[\s\S]*?"rejectionReason" IS NOT NULL/);
    expect(code).toMatch(/UNIQUE INDEX "TeacherPaymentDetails_teacherId_key"/);
  });

  it("keeps the audit trails append-only", () => {
    expect(code).toMatch(/BEFORE UPDATE OR DELETE ON "PayoutEvent"/);
    expect(code).toMatch(/BEFORE UPDATE OR DELETE ON "TeacherPaymentDetailsEvent"/);
    expect(code).toMatch(/RAISE EXCEPTION/);
  });

  it("never lets a teacher or payout be deleted out from under its history", () => {
    const fks = [...code.matchAll(/FOREIGN KEY[^;]*?ON DELETE (RESTRICT|CASCADE|SET NULL|SET DEFAULT|NO ACTION)/g)].map((m) => m[1]);
    expect(fks.length).toBeGreaterThanOrEqual(3);
    expect(fks.every((rule) => rule === "RESTRICT")).toBe(true);
  });

  it("makes the email outbox idempotent", () => {
    expect(code).toMatch(/UNIQUE INDEX "FinancialEmail_idempotencyKey_key"/);
    expect(code).toMatch(/"FinancialEmail_sent_check"/);
  });
});
