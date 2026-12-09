import { beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique, create, KnownError } = vi.hoisted(() => {
  class KnownError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return { findUnique: vi.fn(), create: vi.fn(), KnownError };
});

vi.mock("@repo/database", () => ({
  db: { booking: { findUnique }, review: { create } },
  Prisma: { PrismaClientKnownRequestError: KnownError },
}));

import { REVIEW_COMMENT_MAX, ReviewError, parseReviewInput, submitBookingReview } from "./reviews";

const BOOKING = "22222222-2222-4222-8222-222222222222";
const STUDENT = "11111111-1111-4111-8111-111111111111";
const TEACHER = "33333333-3333-4333-8333-333333333333";
const booking = (over: Record<string, unknown> = {}) => ({
  studentId: STUDENT,
  teacherId: TEACHER,
  status: "CONFIRMED",
  sessions: [{ id: "s1" }],
  ...over,
});

beforeEach(() => vi.resetAllMocks());

const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof ReviewError ? e.status : -1;
  }
};

describe("parseReviewInput", () => {
  it.each([1, 3, 5])("accepts a rating of %i", (rating) => {
    expect(parseReviewInput({ rating })).toEqual({ rating, comment: null });
  });

  it.each([0, 6, 3.5, "5", null, undefined])("rejects a rating of %j", (rating) => {
    expect(() => parseReviewInput({ rating })).toThrow(ReviewError);
  });

  it("stores the comment as plain text, trimmed, without tags or control characters", () => {
    expect(parseReviewInput({ rating: 5, comment: "  Great <b>class</b>\u0000!  " })).toEqual({ rating: 5, comment: "Great class!" });
  });

  it("treats an empty comment as none", () => {
    expect(parseReviewInput({ rating: 4, comment: "   " }).comment).toBeNull();
  });

  it("rejects a comment that is too long or not text", () => {
    expect(() => parseReviewInput({ rating: 4, comment: "x".repeat(REVIEW_COMMENT_MAX + 1) })).toThrow(/under 1000/);
    expect(() => parseReviewInput({ rating: 4, comment: 42 })).toThrow(ReviewError);
  });
});

describe("submitBookingReview", () => {
  const input = { rating: 5, comment: "Great" };

  it("creates the review against the booking's teacher once a class has taken place", async () => {
    findUnique.mockResolvedValue(booking());
    create.mockResolvedValue({ rating: 5, comment: "Great" });

    expect(await submitBookingReview(BOOKING, STUDENT, input)).toEqual({ rating: 5, comment: "Great" });
    expect(create).toHaveBeenCalledWith({
      data: { bookingId: BOOKING, studentId: STUDENT, teacherId: TEACHER, rating: 5, comment: "Great" },
      select: { rating: true, comment: true },
    });
  });

  it("accepts a COMPLETED booking even without a completed session row", async () => {
    findUnique.mockResolvedValue(booking({ status: "COMPLETED", sessions: [] }));
    create.mockResolvedValue({ rating: 5, comment: null });

    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(0);
  });

  it("answers 404 for someone else's booking, the same as a missing one", async () => {
    findUnique.mockResolvedValue(booking({ studentId: "someone-else" }));
    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(404);

    findUnique.mockResolvedValue(null);
    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(404);
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a class that has not taken place, or was cancelled", async () => {
    findUnique.mockResolvedValue(booking({ sessions: [] }));
    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(400);

    findUnique.mockResolvedValue(booking({ status: "CANCELLED" }));
    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it("answers 409 for a second review of the same booking", async () => {
    findUnique.mockResolvedValue(booking());
    create.mockRejectedValue(new KnownError("P2002"));

    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(409);
  });

  it("lets any other database error through", async () => {
    findUnique.mockResolvedValue(booking());
    create.mockRejectedValue(new Error("connection reset"));

    expect(await status(submitBookingReview(BOOKING, STUDENT, input))).toBe(-1);
  });
});
