import { afterEach, describe, expect, it } from "vitest";
import {
  NO_RATES,
  convertInrPaise,
  dayOffsetInZone,
  decideZoneSync,
  formatDateTimeWithZone,
  formatEstimate,
  formatInrPaise,
  isDisplayCurrency,
  isRepeatedWallTime,
  isValidTimeZone,
  localDateKey,
  resolveDisplayCurrency,
  resolveWallTime,
  sameTimeZone,
  setViewerTimeZone,
  suggestCurrencyFromLocale,
  viewerTimeZone,
  wallClock,
  zoneOffsetLabel,
  zonedDate,
  zonedToUtc,
  type DisplayPreferences,
  type RateSnapshot,
} from "./index";

/** "HH:MM" of an instant in a zone. */
const clock = (instant: Date, zone: string) => {
  const m = wallClock(instant, zone).minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const at = (y: number, mo: number, d: number, h: number, min: number, zone: string) => zonedToUtc(y, mo, d, h * 60 + min, zone);

describe("the same instant seen by two people", () => {
  it("India student, US teacher: 9 am in New York is 7:30 pm in India", () => {
    const slot = at(2026, 12, 14, 9, 0, "America/New_York");
    expect(slot.toISOString()).toBe("2026-12-14T14:00:00.000Z");
    expect(clock(slot, "Asia/Kolkata")).toBe("19:30");
  });

  it("US student, India teacher: 8 pm in India is 6:30 am in Los Angeles the same day", () => {
    const slot = at(2026, 12, 14, 20, 0, "Asia/Kolkata");
    expect(slot.toISOString()).toBe("2026-12-14T14:30:00.000Z");
    expect(clock(slot, "America/Los_Angeles")).toBe("06:30");
    expect(localDateKey(slot, "America/Los_Angeles")).toBe("2026-12-14");
  });

  it("UK student, UAE teacher: 6 pm in Dubai is 2 pm in London in winter, 3 pm in summer", () => {
    expect(clock(at(2026, 12, 14, 18, 0, "Asia/Dubai"), "Europe/London")).toBe("14:00");
    expect(clock(at(2027, 7, 14, 18, 0, "Asia/Dubai"), "Europe/London")).toBe("15:00");
  });

  it("crosses midnight into a different calendar date", () => {
    const slot = at(2026, 12, 31, 23, 30, "America/New_York");
    expect(localDateKey(slot, "America/New_York")).toBe("2026-12-31");
    expect(localDateKey(slot, "Asia/Kolkata")).toBe("2027-01-01");
    expect(clock(slot, "Asia/Kolkata")).toBe("10:00");
  });
});

describe("daylight saving", () => {
  it.each([
    ["America/New_York", [2027, 1, 15], "14:00", [2027, 7, 15], "13:00"],
    ["Europe/London", [2027, 1, 15], "09:00", [2027, 7, 15], "08:00"],
    ["Europe/Berlin", [2027, 1, 15], "08:00", [2027, 7, 15], "07:00"],
    ["Asia/Kolkata", [2027, 1, 15], "03:30", [2027, 7, 15], "03:30"],
    ["Asia/Dubai", [2027, 1, 15], "05:00", [2027, 7, 15], "05:00"],
  ] as const)("9 am in %s moves in UTC only where clocks change", (zone, winter, winterUtc, summer, summerUtc) => {
    expect(clock(at(winter[0], winter[1], winter[2], 9, 0, zone), "UTC")).toBe(winterUtc);
    expect(clock(at(summer[0], summer[1], summer[2], 9, 0, zone), "UTC")).toBe(summerUtc);
  });

  it.each([
    ["America/New_York", 2027, 3, 14, 2, 30, "03:00"],
    ["Europe/London", 2027, 3, 28, 1, 30, "02:00"],
    ["Europe/Berlin", 2027, 3, 28, 2, 30, "03:00"],
  ] as const)("a skipped time in %s becomes the moment the clocks jumped to, never earlier", (zone, y, mo, d, h, min, expected) => {
    expect(resolveWallTime(y, mo, d, h * 60 + min, zone).kind).toBe("nonexistent");
    expect(clock(at(y, mo, d, h, min, zone), zone)).toBe(expected);
  });

  it.each([
    ["America/New_York", 2026, 11, 1, 1, 30],
    ["Europe/London", 2027, 10, 31, 1, 30],
    ["Europe/Berlin", 2027, 10, 31, 2, 30],
  ] as const)("a repeated time in %s means the first occurrence, and only the second is flagged", (zone, y, mo, d, h, min) => {
    const r = resolveWallTime(y, mo, d, h * 60 + min, zone);
    if (r.kind !== "ambiguous") throw new Error(`expected ambiguous, got ${r.kind}`);
    expect(r.later.getTime() - r.earlier.getTime()).toBe(3_600_000);
    expect(at(y, mo, d, h, min, zone)).toEqual(r.earlier);
    expect(isRepeatedWallTime(r.earlier, zone)).toBe(false);
    expect(isRepeatedWallTime(r.later, zone)).toBe(true);
  });
});

describe("zone identifiers", () => {
  it("accepts IANA names and refuses offsets and junk", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    for (const bad of ["+05:30", "-0800", "Mars/Olympus", "", "x".repeat(80)]) expect(isValidTimeZone(bad)).toBe(false);
  });

  it("treats old and new spellings as one zone", () => {
    expect(sameTimeZone("Asia/Kolkata", "Asia/Calcutta")).toBe(true);
    expect(sameTimeZone("Asia/Kolkata", "Asia/Dubai")).toBe(false);
  });
});

describe("formatting", () => {
  afterEach(() => setViewerTimeZone(undefined));

  it("never prints a time without saying whose it is", () => {
    const text = formatDateTimeWithZone("2026-12-14T14:00:00Z", "America/New_York");
    expect(text).toContain("America/New York (GMT-5)");
    expect(text).toMatch(/9:00\s?am/i);
    expect(formatDateTimeWithZone("2026-12-14T14:00:00Z", "Asia/Calcutta")).toContain("Asia/Kolkata (GMT+5:30)");
  });

  it("writes a zero offset the same way on every Node version", () => {
    expect(zoneOffsetLabel("Europe/London", "2026-12-14T14:00:00Z")).toBe("GMT");
    expect(zoneOffsetLabel("UTC", "2026-12-14T14:00:00Z")).toBe("GMT");
    expect(zoneOffsetLabel("Europe/London", "2026-07-14T14:00:00Z")).toBe("GMT+1");
  });

  it("uses the chosen zone, and ignores an invalid one", () => {
    setViewerTimeZone("Asia/Dubai");
    expect(viewerTimeZone()).toBe("Asia/Dubai");
    setViewerTimeZone("nonsense");
    expect(viewerTimeZone()).not.toBe("nonsense");
  });

  it("counts calendar days in the viewer's zone, not in 24-hour blocks", () => {
    // 23:00 and 01:00 in India are two hours apart but different days.
    expect(dayOffsetInZone("2026-12-14T19:30:00Z", "2026-12-14T17:30:00Z", "Asia/Kolkata")).toBe(1);
    expect(dayOffsetInZone("2026-12-14T19:30:00Z", "2026-12-14T17:30:00Z", "UTC")).toBe(0);
  });

  it("gives calendar grids a Date that reads as the zone's wall clock", () => {
    const d = zonedDate("2026-12-14T20:00:00Z", "Asia/Kolkata");
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([15, 1, 30]);
  });
});

const rates: RateSnapshot = {
  base: "INR",
  status: "current",
  updatedAt: "2026-12-10T00:02:32.000Z",
  rates: { USD: "0.010794", GBP: "0.008289", EUR: "0.009936", AED: "0.039644", JPY: "1.7" },
  attribution: null,
};

describe("currency conversion", () => {
  it.each([
    ["USD", "10.79", "$10.79"],
    ["GBP", "8.29", "£8.29"],
    ["EUR", "9.94", "€9.94"],
    ["AED", "39.64", "AED 39.64"],
  ])("₹1,000 in %s", (code, major, shown) => {
    expect(convertInrPaise(100_000, code, rates)).toBe(major);
    expect(formatEstimate(100_000, code, rates)?.replace(/\s/g, " ")).toBe(shown);
  });

  it("keeps decimal precision where binary floating point would not", () => {
    // 1.005 is below 1.005 as a double and would round down.
    expect(convertInrPaise(10_050, "USD", { ...rates, rates: { USD: "0.01" } })).toBe("1.01");
  });

  it("respects a currency with no minor unit", () => {
    expect(convertInrPaise(100_000, "JPY", rates)).toBe("1700");
  });

  it("INR is the canonical amount and needs no rate", () => {
    expect(convertInrPaise(100_000, "INR", null)).toBe("1000.00");
    expect(formatInrPaise(100_000)).toBe("₹1,000");
    expect(formatInrPaise(10_000_050)).toBe("₹1,00,000.50");
    expect(formatEstimate(100_000, "INR", rates)).toBeNull();
  });

  it("shows nothing rather than a wrong number when there is no usable rate", () => {
    expect(formatEstimate(100_000, "USD", NO_RATES)).toBeNull();
    expect(formatEstimate(100_000, "CAD", rates)).toBeNull();
    expect(formatEstimate(100_000, "USD", { ...rates, rates: { USD: "0" } })).toBeNull();
    expect(formatEstimate(100_000, "USD", { ...rates, rates: { USD: "abc" } })).toBeNull();
    expect(formatEstimate(100_000, "XYZ", rates)).toBeNull();
  });
});

describe("choosing a currency", () => {
  it("supports the required eight, and refuses anything else", () => {
    for (const code of ["INR", "USD", "GBP", "EUR", "AED", "CAD", "AUD", "SGD"]) expect(isDisplayCurrency(code)).toBe(true);
    for (const bad of ["XYZ", "usd", "", null, 1]) expect(isDisplayCurrency(bad)).toBe(false);
  });

  it("suggests from the locale's region only", () => {
    expect(suggestCurrencyFromLocale(["en-GB"])).toBe("GBP");
    expect(suggestCurrencyFromLocale(["ar-AE"])).toBe("AED");
    expect(suggestCurrencyFromLocale(["de-DE"])).toBe("EUR");
    expect(suggestCurrencyFromLocale(["zh-Hant-HK"])).toBe("HKD");
    expect(suggestCurrencyFromLocale(["en"])).toBeNull();
  });

  it("prefers the saved choice, then the locale, then INR", () => {
    expect(resolveDisplayCurrency({ saved: "INR", savedIsChosen: true, locales: ["en-US"] })).toBe("INR");
    expect(resolveDisplayCurrency({ saved: "GBP", locales: ["en-US"] })).toBe("GBP");
    expect(resolveDisplayCurrency({ saved: "INR", savedIsChosen: false, locales: ["en-US"] })).toBe("USD");
    expect(resolveDisplayCurrency({ saved: null, locales: [] })).toBe("INR");
  });
});

describe("automatic time zone", () => {
  const base: DisplayPreferences = {
    role: "STUDENT", timeZone: null, timeZoneIsManual: false, currency: "INR", currencyIsChosen: false, zoneAffectsAvailability: false,
  };

  it("saves a first or changed zone for a student", () => {
    expect(decideZoneSync(base, "Europe/London")).toBe("save");
    expect(decideZoneSync({ ...base, timeZone: "Asia/Kolkata" }, "Europe/London")).toBe("save");
  });

  it("never overwrites a zone the person chose", () => {
    expect(decideZoneSync({ ...base, timeZone: "Asia/Kolkata", timeZoneIsManual: true }, "Europe/London")).toBe("none");
  });

  it("only suggests when changing it would move a teacher's open hours", () => {
    expect(decideZoneSync({ ...base, role: "TEACHER", zoneAffectsAvailability: true }, "America/New_York")).toBe("suggest");
  });

  it("does nothing when detection fails or nothing changed", () => {
    expect(decideZoneSync(base, null)).toBe("none");
    expect(decideZoneSync({ ...base, timeZone: "Asia/Kolkata" }, "Asia/Calcutta")).toBe("none");
  });
});
