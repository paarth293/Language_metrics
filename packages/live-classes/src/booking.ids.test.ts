import { beforeEach, describe, expect, it, vi } from "vitest";

// bookClass takes a teacher id and a rate id straight from the request. Both
// are @db.Uuid, so a malformed value used to make Prisma throw and the student
// saw "Failed to book class" (500) instead of a clear 404 / 400.
const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), getCoinBalance: vi.fn(), queryRaw: vi.fn() }));
// The availability loader reads the teacher (and the rest of the calendar) in one raw statement.
const NO_TEACHER_ROW = [{ teacher: null, prefs: null, weekly: [], exceptions: [], sessions: [], holds: [], rates: [] }];

vi.mock("@repo/database", () => ({
  InsufficientCoinsError: class extends Error {},
  db: {
    teacherProfile: { findUnique: mocks.findUnique },
    classSession: { findFirst: mocks.findUnique },
    $queryRaw: mocks.queryRaw,
    $transaction: vi.fn(),
  },
  getCoinBalance: mocks.getCoinBalance,
}));
vi.mock("./demo", () => ({ DEMO_CLASS_COINS: 0, DEMO_CLASS_MINUTES: 10, assertDemoAvailable: vi.fn() }));
vi.mock("./settlement", () => ({ holdCoinsForSession: vi.fn() }));

import { BookingError, bookClass, rescheduleClass } from "./booking";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const TEACHER = "22222222-2222-4222-8222-222222222222";
const RATE = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findUnique.mockResolvedValue(null);
  mocks.queryRaw.mockResolvedValue(NO_TEACHER_ROW);
});

describe("bookClass: ids from the request", () => {
  it.each(["abc", "1", "", "22222222-2222-4222-8222-22222222222g"])(
    "reports teacher id %j as not found (404) without querying",
    async (teacherId) => {
      const err = await bookClass({ studentId: STUDENT, teacherId, rateId: RATE }).catch((e) => e);
      expect(err).toBeInstanceOf(BookingError);
      expect(err).toMatchObject({ code: "TEACHER_NOT_AVAILABLE", httpStatus: 404 });
      expect(mocks.queryRaw).not.toHaveBeenCalled();
    }
  );

  it.each(["abc", "rate-1", ""])("reports rate id %j as invalid (400) without querying", async (rateId) => {
    const err = await bookClass({ studentId: STUDENT, teacherId: TEACHER, rateId }).catch((e) => e);
    expect(err).toBeInstanceOf(BookingError);
    expect(err).toMatchObject({ code: "INVALID_RATE", httpStatus: 400 });
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it("still looks up a well-formed teacher, and a demo booking has no rate to check", async () => {
    const err = await bookClass({ studentId: STUDENT, teacherId: TEACHER, rateId: null }).catch((e) => e);
    expect(err).toMatchObject({ code: "TEACHER_NOT_AVAILABLE", httpStatus: 404 });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe("rescheduleClass: session id from the request", () => {
  const future = new Date(Date.now() + 86_400_000);

  it.each(["abc", "1", ""])("reports session id %j as not found (404) without querying", async (sessionId) => {
    const err = await rescheduleClass({ studentId: STUDENT, sessionId, newStart: future }).catch((e) => e);
    expect(err).toBeInstanceOf(BookingError);
    expect(err).toMatchObject({ code: "SESSION_NOT_FOUND", httpStatus: 404 });
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("still looks up a well-formed id", async () => {
    const err = await rescheduleClass({ studentId: STUDENT, sessionId: RATE, newStart: future }).catch((e) => e);
    expect(err).toMatchObject({ code: "SESSION_NOT_FOUND" });
    expect(mocks.findUnique).toHaveBeenCalledTimes(1);
  });
});
