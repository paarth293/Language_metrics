import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  studentFind: vi.fn(),
  studentUpdate: vi.fn(),
  teacherFind: vi.fn(),
  teacherUpdate: vi.fn(),
  saveTeacherTimeZone: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  db: {
    studentProfile: { findUnique: mocks.studentFind, update: mocks.studentUpdate },
    teacherProfile: { findUnique: mocks.teacherFind, update: mocks.teacherUpdate },
  },
}));
vi.mock("./teacher-schedule", () => ({
  ScheduleValidationError: class ScheduleValidationError extends Error {
    constructor(public errors: string[]) {
      super(errors[0]);
      this.name = "ScheduleValidationError";
    }
  },
  saveTeacherTimeZone: mocks.saveTeacherTimeZone,
}));

import { getDisplayPreferences, updateDisplayPreferences } from "./display-preferences";

const student = (over: Record<string, unknown> = {}) => ({
  timeZone: null,
  timeZoneIsManual: false,
  preferredCurrency: "INR",
  currencyIsChosen: false,
  ...over,
});
const teacher = (over: Record<string, unknown> = {}) => ({
  timeZone: null,
  timeZoneIsManual: false,
  displayCurrency: null,
  availability: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.studentFind.mockResolvedValue(student());
  mocks.teacherFind.mockResolvedValue(teacher());
});

describe("reading preferences", () => {
  it("does not assume a student with nothing saved is in India", async () => {
    expect((await getDisplayPreferences("s", "STUDENT")).timeZone).toBeNull();
  });

  it("reads a teacher's old hours in the platform default they were entered against", async () => {
    mocks.teacherFind.mockResolvedValue(teacher({ availability: [{ id: "a" }] }));
    expect(await getDisplayPreferences("t", "TEACHER")).toMatchObject({ timeZone: "Asia/Kolkata", zoneAffectsAvailability: true });
  });
});

describe("saving a currency", () => {
  it("stores a student's choice and marks it as chosen", async () => {
    await updateDisplayPreferences("s", "STUDENT", { currency: "AED" });
    expect(mocks.studentUpdate).toHaveBeenCalledWith({ where: { userId: "s" }, data: { preferredCurrency: "AED", currencyIsChosen: true } });
  });

  it("stores a teacher's display currency without touching their rates", async () => {
    await updateDisplayPreferences("t", "TEACHER", { currency: "GBP" });
    expect(mocks.teacherUpdate).toHaveBeenCalledWith({ where: { userId: "t" }, data: { displayCurrency: "GBP" } });
  });

  it.each(["XXX", "usd", "", 12, null, { code: "USD" }])("rejects %j and writes nothing", async (currency) => {
    await expect(updateDisplayPreferences("s", "STUDENT", { currency })).rejects.toMatchObject({ name: "ScheduleValidationError" });
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });
});

describe("saving a time zone", () => {
  it.each(["+05:30", "Mars/Base", "", 330])("rejects %j", async (timeZone) => {
    await expect(updateDisplayPreferences("s", "STUDENT", { timeZone })).rejects.toMatchObject({ name: "ScheduleValidationError" });
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });

  it("rejects an unknown source", async () => {
    await expect(
      updateDisplayPreferences("s", "STUDENT", { timeZone: "Europe/London", timeZoneSource: "guess" })
    ).rejects.toMatchObject({ name: "ScheduleValidationError" });
  });

  it("writes nothing when the zone is fine but the currency is not", async () => {
    await expect(updateDisplayPreferences("s", "STUDENT", { timeZone: "Europe/London", currency: "XXX" })).rejects.toThrow();
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });

  it("fills in the detected zone for a new student", async () => {
    await updateDisplayPreferences("s", "STUDENT", { timeZone: "America/New_York", timeZoneSource: "detected" });
    expect(mocks.studentUpdate).toHaveBeenCalledWith({ where: { userId: "s" }, data: { timeZone: "America/New_York", timeZoneIsManual: false } });
  });

  it("never lets detection overwrite a zone the student picked", async () => {
    mocks.studentFind.mockResolvedValue(student({ timeZone: "Asia/Dubai", timeZoneIsManual: true }));
    await updateDisplayPreferences("s", "STUDENT", { timeZone: "Europe/London", timeZoneSource: "detected" });
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });

  it("never lets detection move a teacher's open hours", async () => {
    mocks.teacherFind.mockResolvedValue(teacher({ timeZone: "Asia/Kolkata", availability: [{ id: "a" }] }));
    await updateDisplayPreferences("t", "TEACHER", { timeZone: "Europe/London", timeZoneSource: "detected" });
    expect(mocks.saveTeacherTimeZone).not.toHaveBeenCalled();
  });

  it("saves a teacher's own pick through the calendar-safe path", async () => {
    await updateDisplayPreferences("t", "TEACHER", { timeZone: "Europe/London", timeZoneSource: "manual" });
    expect(mocks.saveTeacherTimeZone).toHaveBeenCalledWith({
      teacherId: "t",
      timeZone: "Europe/London",
      manual: true,
      acknowledgeConflicts: false,
    });
  });

  it("goes back to following the device when asked", async () => {
    mocks.studentFind.mockResolvedValue(student({ timeZone: "Asia/Dubai", timeZoneIsManual: true }));
    await updateDisplayPreferences("s", "STUDENT", { timeZone: "Europe/London", timeZoneSource: "automatic" });
    expect(mocks.studentUpdate).toHaveBeenCalledWith({ where: { userId: "s" }, data: { timeZone: "Europe/London", timeZoneIsManual: false } });
  });
});
