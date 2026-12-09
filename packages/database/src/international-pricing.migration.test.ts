// Reads the international-pricing migration as a file; never opens a database.
// Guards the "additive only, preserve production data" rule.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(__dirname, "..", "prisma", "migrations", "20261208000000_international_pricing_foundation", "migration.sql"),
  "utf8",
);
const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

describe("international pricing migration", () => {
  it("is additive: nothing is dropped, rewritten or deleted", () => {
    for (const forbidden of [/\bDROP\b/i, /\bTRUNCATE\b/i, /\bDELETE\s+FROM\b/i, /\bUPDATE\s+"/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET\s+NOT\s+NULL/i]) {
      expect(code).not.toMatch(forbidden);
    }
  });
  it("every new column on an existing table is nullable or has a default", () => {
    const additions = [...code.matchAll(/ADD COLUMN\s+"(\w+)"\s+([^,;]+)/g)];
    expect(additions.length).toBeGreaterThan(10);
    for (const [, name, definition] of additions) {
      expect(definition, name).toSatisfy((d: string) => !/NOT NULL/i.test(d) || /DEFAULT/i.test(d));
    }
  });
  it("uses Decimal for money and rates, never floating point", () => {
    expect(code).not.toMatch(/DOUBLE PRECISION|\bREAL\b|\bFLOAT\b/i);
    expect(code).toMatch(/"rate" DECIMAL\(20,10\)/);
  });
  it("makes the audit tables append-only", () => {
    expect(code).toMatch(/"ExchangeRate_append_only"/);
    expect(code).toMatch(/"PaymentPricingSnapshot_append_only"/);
  });
});
