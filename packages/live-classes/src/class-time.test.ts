import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ studentFind: vi.fn(), teacherFind: vi.fn() }));
vi.mock("@repo/database", () => ({
  db: { studentProfile: { findUnique: mocks.studentFind }, teacherProfile: { findUnique: mocks.teacherFind } },
}));

import { describeClassTime, participantZones, studentZone } from "./class-time";

// One booked instant, written for each recipient of a notification.
const start = new Date("2026-12-14T14:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.studentFind.mockResolvedValue(null);
  mocks.teacherFind.mockResolvedValue(null);
});

describe("describeClassTime", () => {
  it.each([
    ["Asia/Kolkata", "Mon, 14 Dec 2026, 7:30 pm, Asia/Kolkata (GMT+5:30)"],
    ["America/New_York", "Mon, 14 Dec 2026, 9:00 am, America/New York (GMT-5)"],
    ["Europe/London", "Mon, 14 Dec 2026, 2:00 pm, Europe/London (GMT)"],
    ["Asia/Dubai", "Mon, 14 Dec 2026, 6:00 pm, Asia/Dubai (GMT+4)"],
  ])("names the zone for %s", (zone, expected) => {
    expect(describeClassTime(start, zone)).toBe(expected);
  });

  it("shows the next day where the class falls after midnight", () => {
    expect(describeClassTime(new Date("2026-12-14T20:00:00Z"), "Asia/Kolkata")).toMatch(/^Tue, 15 Dec 2026, 1:30 am/);
  });

  it("follows daylight saving", () => {
    expect(describeClassTime(new Date("2026-07-14T14:00:00Z"), "America/New_York")).toMatch(/10:00 am.*GMT-4/);
  });

  it("says nothing for a missing instant", () => {
    expect(describeClassTime(null, "UTC")).toBeNull();
    expect(describeClassTime(new Date("nonsense"), "UTC")).toBeNull();
  });
});

describe("whose zone is used", () => {
  it("falls back to UTC, not India, for a student with no zone", () => {
    expect(studentZone(null, undefined, "Mars/Base")).toBe("UTC");
  });

  it("prefers the saved profile zone over the one sent with the booking", async () => {
    mocks.studentFind.mockResolvedValue({ timeZone: "Asia/Dubai" });
    mocks.teacherFind.mockResolvedValue({ timeZone: "Europe/London" });
    expect(await participantZones("s", "t", "America/New_York")).toEqual({ student: "Asia/Dubai", teacher: "Europe/London" });
  });

  it("uses the booking's zone when the profile has none", async () => {
    expect(await participantZones("s", "t", "America/New_York")).toEqual({ student: "America/New_York", teacher: "Asia/Kolkata" });
  });

  it("still answers when the lookup fails, so wording cannot break a booking", async () => {
    mocks.studentFind.mockRejectedValue(new Error("db down"));
    mocks.teacherFind.mockRejectedValue(new Error("db down"));
    expect(await participantZones("s", "t")).toEqual({ student: "UTC", teacher: "Asia/Kolkata" });
  });
});
