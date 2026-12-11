import { describe, expect, it } from "vitest";
import { filterCurrency, listedInrPaise, teacherListingExtras } from "./teacher-listing";

const hourly = { type: "HOURLY", amount: 50_000, currency: "INR" };

describe("filterCurrency", () => {
  it("keeps a currency the booking rate source can convert", () => {
    expect(filterCurrency("USD")).toBe("USD");
  });

  it.each(["AED", "XXX", "", null, undefined])("compares budgets in INR for %j", (value) => {
    expect(filterCurrency(value)).toBe("INR");
  });
});

describe("listedInrPaise", () => {
  it("passes an INR rate through unchanged", async () => {
    expect(await listedInrPaise(hourly)).toBe(50_000);
  });

  it("is null when the teacher has no hourly rate", async () => {
    expect(await listedInrPaise(undefined)).toBeNull();
  });
});

describe("teacherListingExtras", () => {
  // Friday 11 December 2026, 06:00 UTC.
  const now = new Date("2026-12-11T06:00:00Z");
  const mondayNine = [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }];

  it("gives the next opening as an instant in the teacher's zone, not the server's", async () => {
    const kolkata = await teacherListingExtras({ timeZone: "Asia/Kolkata", rates: [hourly], availability: mondayNine }, now);
    const newYork = await teacherListingExtras({ timeZone: "America/New_York", rates: [hourly], availability: mondayNine }, now);

    expect(kolkata).toEqual({ timeZone: "Asia/Kolkata", hourlyRateInrPaise: 50_000, nextAvailableAt: "2026-12-14T03:30:00.000Z" });
    expect(newYork.nextAvailableAt).toBe("2026-12-14T14:00:00.000Z");
  });

  it("falls back to the default teacher zone and reports no opening without hours", async () => {
    const extras = await teacherListingExtras({ timeZone: null, rates: [], availability: [] }, now);
    expect(extras).toEqual({ timeZone: "Asia/Kolkata", hourlyRateInrPaise: null, nextAvailableAt: null });
  });
});
