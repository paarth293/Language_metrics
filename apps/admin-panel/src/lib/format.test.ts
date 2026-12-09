import { describe, expect, it } from "vitest";
import {
  EMPTY_VALUE,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatInr,
  formatInrCompact,
  formatInteger,
  formatPercent,
} from "./format";

describe("admin number formatting never pads and never leaks NaN/-0", () => {
  it("prints integers without leading zeros", () => {
    expect(formatInteger(0)).toBe("0");
    expect(formatInteger(5)).toBe("5");
    expect(formatInteger(25)).toBe("25");
    expect(formatInteger(500)).toBe("500");
    expect(formatInteger(1234567)).toBe("12,34,567");
  });

  it("never prints -0", () => {
    expect(formatInteger(-0)).toBe("0");
    expect(formatInteger(-0.2)).toBe("0");
    expect(formatDecimal(-0)).toBe("0");
    expect(formatPercent(-0)).toBe("0%");
    expect(formatInr(-0)).toBe("₹0");
  });

  it("renders non-finite input as an em dash", () => {
    for (const bad of [NaN, Infinity, -Infinity, null, undefined]) {
      expect(formatInteger(bad)).toBe(EMPTY_VALUE);
      expect(formatDecimal(bad)).toBe(EMPTY_VALUE);
      expect(formatPercent(bad)).toBe(EMPTY_VALUE);
      expect(formatInr(bad)).toBe(EMPTY_VALUE);
      expect(formatInrCompact(bad)).toBe(EMPTY_VALUE);
    }
  });

  it("formats percentages without trailing zeros", () => {
    expect(formatPercent(12.4)).toBe("12.4%");
    expect(formatPercent(5)).toBe("5%");
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(99.456, 2)).toBe("99.46%");
  });
});

describe("rupee formatting from paise", () => {
  it("shows whole rupees without decimals", () => {
    expect(formatInr(0)).toBe("₹0");
    expect(formatInr(500_00)).toBe("₹500");
    expect(formatInr(5_00)).toBe("₹5");
    expect(formatInr(7_00)).toBe("₹7");
    expect(formatInr(123456_00)).toBe("₹1,23,456");
  });

  it("shows exactly two decimals when there is a paise part", () => {
    expect(formatInr(500_50)).toBe("₹500.50");
    expect(formatInr(1)).toBe("₹0.01");
  });

  it("puts the sign before the currency symbol", () => {
    expect(formatInr(-250_00)).toBe("-₹250");
  });

  it("compacts large amounts and keeps small ones exact", () => {
    expect(formatInrCompact(0)).toBe("₹0");
    expect(formatInrCompact(7_00)).toBe("₹7");
    expect(formatInrCompact(950_00)).toBe("₹950");
    expect(formatInrCompact(1_500_00)).toBe("₹1.5k");
    expect(formatInrCompact(1_000_00)).toBe("₹1k");
    expect(formatInrCompact(240_000_00)).toBe("₹2.4L");
    expect(formatInrCompact(12_000_000_00)).toBe("₹1.2Cr");
  });
});

describe("date formatting keeps meaningful zeros", () => {
  it("pads day-of-month and clock times, which are fixed-width by convention", () => {
    const d = new Date("2026-12-08T08:05:00Z"); // 13:35 IST
    expect(formatDate(d)).toBe("08 Dec 2026");
    expect(formatDateTime(d)).toBe("08 Dec 2026, 13:35");
  });

  it("falls back for missing or invalid dates", () => {
    expect(formatDate(null)).toBe(EMPTY_VALUE);
    expect(formatDate("not a date")).toBe(EMPTY_VALUE);
    expect(formatDateTime(undefined)).toBe(EMPTY_VALUE);
  });
});
