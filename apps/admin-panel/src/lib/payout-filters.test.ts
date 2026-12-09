import { describe, expect, it } from "vitest";
import { parsePayoutFilters } from "./payout-filters";

describe("parsePayoutFilters", () => {
  it("accepts known values and reads dates as India time, with the end day included", () => {
    const { filters, errors } = parsePayoutFilters({ status: "PAID", method: "UPI", from: "2026-12-01", to: "2026-12-09", teacher: "11111111-1111-4111-8111-111111111111" });
    expect(errors).toEqual([]);
    expect(filters.status).toBe("PAID");
    expect(filters.method).toBe("UPI");
    expect(filters.from?.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(filters.to?.toISOString()).toBe("2026-12-09T18:30:00.000Z");
  });
  it("drops and reports anything malformed instead of passing it on", () => {
    const { filters, errors, form } = parsePayoutFilters({ status: "PAID'; DROP TABLE", method: "CASH", from: "yesterday", to: "2026-02-31", teacher: "not-a-uuid" });
    expect(filters).toEqual({});
    expect(errors).toHaveLength(5);
    expect(form).toEqual({ status: "", method: "", teacherId: "", from: "", to: "" });
  });
  it("ignores a backwards range", () => {
    const { filters, errors } = parsePayoutFilters({ from: "2026-12-09", to: "2026-12-01" });
    expect(filters).toEqual({});
    expect(errors[0]).toMatch(/backwards/);
  });
  it("takes the first value of a repeated parameter", () => {
    expect(parsePayoutFilters({ status: ["FAILED", "PAID"] }).filters.status).toBe("FAILED");
  });
});
