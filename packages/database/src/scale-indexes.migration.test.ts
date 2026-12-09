// Checks the 2026-12-09 index migrations (audit items #22 and #23) as files.
// Never opens a database. The index names and definitions are the ones
// `prisma migrate diff` produces for the schema, so the database and
// schema.prisma cannot drift apart.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const PRISMA_DIR = join(__dirname, "..", "prisma");

const INDEXES = [
  { folder: "20261209000000_payment_order_status_created_idx", sql: `"RazorpayOrder_status_createdAt_idx" ON "RazorpayOrder" ("status", "createdAt")`, model: "PaymentOrder", schema: "@@index([status, createdAt])" },
  { folder: "20261209000001_admin_audit_log_created_idx", sql: `"AdminAuditLog_created_at_idx" ON "AdminAuditLog" ("created_at" DESC)`, model: "AdminAuditLog", schema: "@@index([createdAt(sort: Desc)])" },
  { folder: "20261209000002_complaint_student_created_idx", sql: `"Complaint_studentId_createdAt_idx" ON "Complaint" ("studentId", "createdAt" DESC)`, model: "Complaint", schema: "@@index([studentId, createdAt(sort: Desc)])" },
  { folder: "20261209000003_payment_user_idx", sql: `"Payment_userId_idx" ON "Payment" ("userId")`, model: "Payment", schema: "@@index([userId])" },
  { folder: "20261209000004_review_student_idx", sql: `"Review_studentId_idx" ON "Review" ("studentId")`, model: "Review", schema: "@@index([studentId])" },
  { folder: "20261209000005_teacher_document_teacher_idx", sql: `"TeacherDocument_teacherId_idx" ON "TeacherDocument" ("teacherId")`, model: "TeacherDocument", schema: "@@index([teacherId])" },
  { folder: "20261209000006_interview_teacher_idx", sql: `"Interview_teacherId_idx" ON "Interview" ("teacherId")`, model: "Interview", schema: "@@index([teacherId])" },
  { folder: "20261209000007_device_token_user_idx", sql: `"DeviceToken_userId_idx" ON "DeviceToken" ("userId")`, model: "DeviceToken", schema: "@@index([userId])" },
];

/** SQL statements with `--` comments removed. */
function statements(sql: string): string[] {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const read = (...parts: string[]) => readFileSync(join(PRISMA_DIR, ...parts), "utf8");
const model = (name: string) => read("schema.prisma").match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? "";

describe("scale index migrations", () => {
  for (const index of INDEXES) {
    describe(index.folder, () => {
      const dir = join(PRISMA_DIR, "migrations", index.folder);
      const name = index.sql.split(" ON ")[0];

      it("has a migration and a rollback file", () => {
        expect(existsSync(join(dir, "migration.sql"))).toBe(true);
        expect(existsSync(join(dir, "rollback.sql"))).toBe(true);
      });

      it("creates exactly one index, concurrently, so writes are never locked", () => {
        expect(statements(read("migrations", index.folder, "migration.sql"))).toEqual([
          `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${index.sql}`,
        ]);
      });

      it("rolls back by dropping exactly that index, concurrently", () => {
        expect(statements(read("migrations", index.folder, "rollback.sql"))).toEqual([`DROP INDEX CONCURRENTLY IF EXISTS ${name}`]);
      });

      it(`declares the index on ${index.model} in schema.prisma`, () => {
        expect(model(index.model)).toContain(index.schema);
      });
    });
  }

  it("never mixes a CONCURRENTLY statement with anything else in one migration (it cannot run in a transaction)", () => {
    for (const folder of readdirSync(join(PRISMA_DIR, "migrations"))) {
      const file = join(PRISMA_DIR, "migrations", folder, "migration.sql");
      if (!existsSync(file)) continue;
      const sql = statements(readFileSync(file, "utf8"));
      if (sql.some((s) => /\bCONCURRENTLY\b/i.test(s))) expect({ folder, count: sql.length }).toEqual({ folder, count: 1 });
    }
  });
});
