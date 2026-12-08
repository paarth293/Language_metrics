import { describe, expect, it } from "vitest";
import { coins, formatCount, formatHours, formatRating, formatRupees, formatRupeesExact } from "@repo/student-portal/format";

describe("student portal number formatting", () => {
  it("never keeps padding: 0500 → 500, 005 → 5, 00025 → 25", () => {
    expect(formatCount("0500")).toBe("500");
    expect(formatCount("005")).toBe("5");
    expect(formatCount("00025")).toBe("25");
    expect(coins("0500")).toBe("500");
  });

  it("prints zero as 0, not blank, not 00, not a dash", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount("0")).toBe("0");
    expect(formatCount("000")).toBe("0");
    expect(coins(0)).toBe("0");
    expect(formatRupees(0)).toBe("₹0");
  });

  it("never prints -0", () => {
    expect(formatCount(-0)).toBe("0");
    expect(formatCount(-0.4)).toBe("0");
  });

  it("groups the Indian way, pinned so server and browser agree", () => {
    expect(coins(500)).toBe("500");
    expect(coins(12500)).toBe("12,500");
    expect(coins(100000)).toBe("1,00,000");
    expect(formatRupees(1500)).toBe("₹1,500");
  });

  it("leaves the sign of a negative figure to the caller", () => {
    // Wallet rows print their own "+"/"−" and pass the absolute value.
    expect(coins(-250)).toBe("-250");
  });

  it("shows a dash for a figure that is missing or not a number", () => {
    for (const v of [null, undefined, "", "abc", NaN, Infinity]) {
      expect(formatCount(v)).toBe("—");
      expect(formatRupees(v)).toBe("—");
      expect(formatRating(v)).toBe("—");
      expect(formatHours(v)).toBe("—");
    }
  });

  it("formats invoice amounts from paise with two decimals", () => {
    expect(formatRupeesExact(120000)).toBe("₹1,200.00");
    expect(formatRupeesExact(450050)).toBe("₹4,500.50");
    expect(formatRupeesExact(0)).toBe("₹0.00");
  });

  it("rounds ratings to one decimal and treats 0 as 'no rating yet'", () => {
    expect(formatRating(4.666666)).toBe("4.7");
    expect(formatRating(4)).toBe("4.0");
    expect(formatRating(0)).toBe("—");
  });

  it("drops a trailing .0 from hours but keeps a real fraction", () => {
    expect(formatHours(2)).toBe("2");
    expect(formatHours(2.5)).toBe("2.5");
    expect(formatHours(2.04)).toBe("2");
    expect(formatHours(0)).toBe("0");
  });
});
