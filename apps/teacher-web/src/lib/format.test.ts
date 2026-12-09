import { describe, expect, it } from "vitest";
import {
  formatCoins,
  formatCount,
  formatRating,
  formatCoinRupees,
  formatRupees,
  formatRupeesCompact,
  formatRupeesExact,
} from "./format";

describe("formatCount", () => {
  it("prints plain integers without padding", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(5)).toBe("5");
    expect(formatCount(25)).toBe("25");
  });

  it("drops leading zeros that arrive on string values", () => {
    expect(formatCount("0500")).toBe("500");
    expect(formatCount("00025")).toBe("25");
    expect(formatCount("005")).toBe("5");
    expect(formatCount("000")).toBe("0");
  });

  it("groups thousands the Indian way", () => {
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(1234567)).toBe("12,34,567");
  });

  it("shows a placeholder, not 0, when there is no value", () => {
    expect(formatCount(null)).toBe("—");
    expect(formatCount(undefined)).toBe("—");
    expect(formatCount("")).toBe("—");
    expect(formatCount("abc")).toBe("—");
    expect(formatCount(Number.NaN)).toBe("—");
  });

  it("never prints a negative zero", () => {
    expect(formatCount(-0.2)).toBe("0");
  });
});

describe("formatCoins", () => {
  it("shows 500 for 500, never 0500", () => {
    expect(formatCoins(500)).toBe("500");
    expect(formatCoins("0500")).toBe("500");
  });

  it("shows zero as 0", () => {
    expect(formatCoins(0)).toBe("0");
    expect(formatCoins(0, { signed: true })).toBe("0");
  });

  it("signs credits and debits when asked", () => {
    expect(formatCoins(25, { signed: true })).toBe("+25");
    expect(formatCoins(-25, { signed: true })).toBe("−25");
    expect(formatCoins(-1500, { signed: true })).toBe("−1,500");
  });

  it("leaves the sign off by default", () => {
    expect(formatCoins(25)).toBe("25");
    expect(formatCoins(-25)).toBe("-25");
  });
});

describe("formatRupees", () => {
  it("converts paise to whole rupees", () => {
    expect(formatRupees(450000)).toBe("₹4,500");
    expect(formatRupees(0)).toBe("₹0");
    expect(formatRupees(1000)).toBe("₹10");
  });

  it("groups lakhs", () => {
    expect(formatRupees(1_00_00_000)).toBe("₹1,00,000");
  });

  it("shows a placeholder for a missing amount", () => {
    expect(formatRupees(null)).toBe("—");
  });
});

describe("formatRupeesExact", () => {
  it("keeps two decimals, including a meaningful trailing zero", () => {
    expect(formatRupeesExact(450050)).toBe("₹4,500.50");
    expect(formatRupeesExact(450000)).toBe("₹4,500.00");
    expect(formatRupeesExact(5)).toBe("₹0.05");
  });
});

describe("formatRupeesCompact", () => {
  it("abbreviates large figures", () => {
    expect(formatRupeesCompact(999_00)).toBe("₹999");
    expect(formatRupeesCompact(45_000_00)).toBe("₹45k");
    expect(formatRupeesCompact(1_20_000_00)).toBe("₹1.2L");
    expect(formatRupeesCompact(2_50_00_000_00)).toBe("₹2.5Cr");
  });
});

describe("formatRating", () => {
  it("keeps the meaningful decimal", () => {
    expect(formatRating(4)).toBe("4.0");
    expect(formatRating(4.55)).toBe("4.5");
  });

  it("shows a placeholder when there are no reviews", () => {
    expect(formatRating(0)).toBe("—");
    expect(formatRating(null)).toBe("—");
  });
});

describe("formatCoinRupees", () => {
  it("shows coins as rupees one for one, where formatRupees would divide by 100", () => {
    expect(formatCoinRupees(700)).toBe("₹700");
    expect(formatRupees(700)).toBe("₹7");
    expect(formatCoinRupees(1_234_567)).toBe("₹12,34,567");
  });

  it("keeps zero and rounds stray fractions, never printing -0 or NaN", () => {
    expect(formatCoinRupees(0)).toBe("₹0");
    expect(formatCoinRupees(-0)).toBe("₹0");
    expect(formatCoinRupees(699.6)).toBe("₹700");
    expect(formatCoinRupees("700")).toBe("₹700");
    expect(formatCoinRupees(undefined)).toBe("—");
    expect(formatCoinRupees(Number.NaN)).toBe("—");
  });
});
