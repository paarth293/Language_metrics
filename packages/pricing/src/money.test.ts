import { describe, expect, it } from "vitest";
import { dec, formatGatewayAmount, fromMinorUnits, roundToCurrency, toMinorUnits } from "./money";

describe("money", () => {
  it("avoids binary float error", () => {
    // 0.1 + 0.2 !== 0.3 with floats
    expect(dec("0.1").plus("0.2").toString()).toBe("0.3");
    expect(toMinorUnits("1.005", "USD")).toBe(101); // half-up, not float 1.00
    expect(toMinorUnits("1.015", "USD")).toBe(102);
  });
  it("respects currency minor units", () => {
    expect(toMinorUnits("1.17", "USD")).toBe(117);
    expect(toMinorUnits("1234.5", "JPY")).toBe(1235);
    expect(formatGatewayAmount("1234.5", "JPY")).toBe("1235");
    expect(formatGatewayAmount("100", "INR")).toBe("100.00");
    expect(fromMinorUnits(21200, "INR").toString()).toBe("212");
  });
  it("rejects fractional numbers", () => {
    expect(() => dec(1.17)).toThrow(TypeError);
    expect(roundToCurrency("2.675", "EUR").toString()).toBe("2.68");
  });
});
