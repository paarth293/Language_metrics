import { describe, expect, it } from "vitest";
import { PLATFORM_COMMISSION_PCT, proportionalSplit, splitRevenue, teacherEarningReleaseAt } from "@repo/api-contracts";

describe("teacherEarningReleaseAt: no automatic hold; an admin decides when to pay", () => {
  it("earnings are available for payout the moment the class settles", () => {
    const settled = new Date("2026-12-09T10:00:00Z");
    expect(teacherEarningReleaseAt(settled).getTime()).toBe(settled.getTime());
  });

  it("returns a new Date, so a caller cannot mutate the original", () => {
    const settled = new Date("2026-12-09T10:00:00Z");
    expect(teacherEarningReleaseAt(settled)).not.toBe(settled);
  });
});

describe("splitRevenue: the one commission calculation", () => {
  it("platform keeps 30%: a ₹1,000 class is ₹300 commission and ₹700 to the teacher", () => {
    expect(splitRevenue(1000)).toEqual({ gross: 1000, commissionPct: 30, commission: 300, teacher: 700 });
  });

  it("a ₹500 class is ₹150 commission and ₹350 to the teacher", () => {
    expect(splitRevenue(500)).toMatchObject({ commission: 150, teacher: 350 });
  });

  it("uses the platform constant by default", () => {
    expect(PLATFORM_COMMISSION_PCT).toBe(30);
    expect(splitRevenue(100).commissionPct).toBe(30);
  });

  it("rounds half up on integers, never through floats", () => {
    // 333 * 30% = 99.9 -> 100; 5 * 30% = 1.5 -> 2 (half up); 1 * 30% = 0.3 -> 0.
    expect(splitRevenue(333)).toMatchObject({ commission: 100, teacher: 233 });
    expect(splitRevenue(5)).toMatchObject({ commission: 2, teacher: 3 });
    expect(splitRevenue(1)).toMatchObject({ commission: 0, teacher: 1 });
    // The float trap: 0.1 * 3 style error would land one coin off here.
    expect(splitRevenue(29)).toMatchObject({ commission: 9, teacher: 20 });
  });

  it("matches the Math.round the old call sites used, for every amount", () => {
    for (let gross = 0; gross <= 5000; gross++) {
      for (const pct of [0, 20, 30, 33, 100]) {
        expect(splitRevenue(gross, pct).commission).toBe(Math.round((gross * pct) / 100));
      }
    }
  });

  it("never loses or creates a coin: commission + teacher === gross", () => {
    let seed = 12345;
    const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0);
    for (let i = 0; i < 5000; i++) {
      const gross = next() % 10_000_000;
      const pct = next() % 101;
      const s = splitRevenue(gross, pct);
      expect(s.commission + s.teacher).toBe(gross);
      expect(s.commission).toBeGreaterThanOrEqual(0);
      expect(s.teacher).toBeGreaterThanOrEqual(0);
    }
  });

  it("rejects fractional, negative and unsafe input instead of rounding it away", () => {
    expect(() => splitRevenue(10.5)).toThrow(RangeError);
    expect(() => splitRevenue(-1)).toThrow(RangeError);
    expect(() => splitRevenue(Number.NaN)).toThrow(RangeError);
    expect(() => splitRevenue(Number.MAX_SAFE_INTEGER + 2)).toThrow(RangeError);
    expect(() => splitRevenue(100, 30.5)).toThrow(RangeError);
    expect(() => splitRevenue(100, 101)).toThrow(RangeError);
  });
});

describe("proportionalSplit: partial refunds", () => {
  it("a 50% refund of a ₹1,000 class reverses ₹150 commission and ₹350 teacher share", () => {
    const part = proportionalSplit(splitRevenue(1000), 500);
    expect(part).toMatchObject({ gross: 500, commission: 150, teacher: 350 });
  });

  it("a full amount returns the whole split and zero returns nothing", () => {
    const whole = splitRevenue(333);
    expect(proportionalSplit(whole, 333)).toMatchObject({ commission: whole.commission, teacher: whole.teacher });
    expect(proportionalSplit(whole, 0)).toMatchObject({ gross: 0, commission: 0, teacher: 0 });
  });

  it("the refunded part and the kept part always add back to the original", () => {
    for (const gross of [7, 99, 333, 1000, 12345]) {
      const whole = splitRevenue(gross);
      for (let part = 0; part <= gross; part += Math.max(1, Math.floor(gross / 17))) {
        const refunded = proportionalSplit(whole, part);
        expect(refunded.commission + refunded.teacher).toBe(part);
        expect(refunded.commission).toBeLessThanOrEqual(whole.commission);
        expect(refunded.teacher).toBeLessThanOrEqual(whole.teacher);
      }
    }
  });

  it("refuses a part bigger than the class", () => {
    expect(() => proportionalSplit(splitRevenue(100), 101)).toThrow(RangeError);
  });
});
