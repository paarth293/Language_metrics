import { describe, expect, it } from "vitest";
import { canTransitionPayout, formatPayoutReference, formatReceiptNumber, normalizeUtr, PayoutError } from "./payout-workflow";

describe("canTransitionPayout", () => {
  it("allows the real lifecycle", () => {
    expect(canTransitionPayout("PENDING", "PROCESSING")).toBe(true);
    expect(canTransitionPayout("PENDING", "PAID")).toBe(true);
    expect(canTransitionPayout("PROCESSING", "PAID")).toBe(true);
    expect(canTransitionPayout("PENDING", "CANCELLED")).toBe(true);
    expect(canTransitionPayout("PROCESSING", "FAILED")).toBe(true);
    expect(canTransitionPayout("PAID", "FAILED")).toBe(true); // bank returned it
  });
  it("never resurrects a failed or cancelled payout or walks a payout backwards", () => {
    expect(canTransitionPayout("FAILED", "PAID")).toBe(false);
    expect(canTransitionPayout("FAILED", "PENDING")).toBe(false);
    expect(canTransitionPayout("CANCELLED", "PAID")).toBe(false);
    expect(canTransitionPayout("CANCELLED", "PENDING")).toBe(false);
    expect(canTransitionPayout("PAID", "PENDING")).toBe(false);
    expect(canTransitionPayout("PAID", "PROCESSING")).toBe(false);
    expect(canTransitionPayout("PAID", "CANCELLED")).toBe(false);
    expect(canTransitionPayout("PROCESSING", "PENDING")).toBe(false);
  });
  it("treats a repeat of the same status as harmless", () => {
    for (const s of ["PENDING", "PROCESSING", "PAID", "FAILED", "CANCELLED"]) expect(canTransitionPayout(s, s)).toBe(true);
  });
});

describe("normalizeUtr", () => {
  it("uppercases and strips whitespace so one transfer has one spelling", () => {
    expect(normalizeUtr(" hdfcr52026 120900123 ")).toBe("HDFCR52026120900123");
    expect(normalizeUtr("426912345678")).toBe("426912345678");
  });
  it.each(["", "   ", "12345", "A".repeat(41), "ab$cd%ef", null, undefined, 123456789])("rejects %j", (bad) => {
    expect(() => normalizeUtr(bad)).toThrow(PayoutError);
    try {
      normalizeUtr(bad);
    } catch (e) {
      expect((e as PayoutError).code).toBe("INVALID_UTR");
    }
  });
});

describe("numbering", () => {
  it("formats payout references and receipt numbers", () => {
    expect(formatPayoutReference(2026, 123)).toBe("LMP-2026-000123");
    expect(formatReceiptNumber("2026-27", 7)).toBe("LMR/2026-27/000007");
  });
});
