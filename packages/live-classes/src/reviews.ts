/**
 * Student reviews of a class.
 *
 * The data model and the displays existed (discover ratings, the stars on a
 * past class, the admin reviews page) but nothing let a student write a
 * review, so every teacher showed 0 reviews. This is the write path, shared
 * by the student-web and teacher-web copies of
 * POST /api/students/classes/[id]/review.
 *
 * Only verified reviews: the booking must be the student's own and a class
 * must actually have taken place (the booking COMPLETED, or at least one of
 * its sessions COMPLETED). One review per booking, enforced by the unique
 * Review.bookingId, so a double submit cannot create two.
 */
import { db, Prisma } from "@repo/database";

export const REVIEW_COMMENT_MAX = 1000;

export class ReviewError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string
  ) {
    super(message);
    this.name = "ReviewError";
  }
}

export interface ReviewInput {
  rating: number;
  comment: string | null;
}

/** Validate a request body. Comments are stored as plain text: tags and control characters are removed. */
export function parseReviewInput(body: unknown): ReviewInput {
  const { rating, comment } = (body ?? {}) as { rating?: unknown; comment?: unknown };
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ReviewError(400, "Choose a rating from 1 to 5 stars.");
  }
  if (comment !== undefined && comment !== null && typeof comment !== "string") {
    throw new ReviewError(400, "The comment must be text.");
  }
  const text = (comment ?? "")
    .replace(/<[^>]*>/g, "")
    // eslint-disable-next-line no-control-regex -- removing control characters is the point.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (text.length > REVIEW_COMMENT_MAX) {
    throw new ReviewError(400, `Keep the comment under ${REVIEW_COMMENT_MAX} characters.`);
  }
  return { rating, comment: text === "" ? null : text };
}

export async function submitBookingReview(
  bookingId: string,
  studentId: string,
  input: ReviewInput
): Promise<ReviewInput> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    select: {
      studentId: true,
      teacherId: true,
      status: true,
      sessions: { where: { status: "COMPLETED" }, select: { id: true }, take: 1 },
    },
  });
  // Someone else's booking looks the same as a missing one: no probing.
  if (!booking || booking.studentId !== studentId) throw new ReviewError(404, "Booking not found.");
  if (booking.status === "CANCELLED") throw new ReviewError(400, "A cancelled class cannot be reviewed.");
  if (booking.status !== "COMPLETED" && booking.sessions.length === 0) {
    throw new ReviewError(400, "You can review a class once it has taken place.");
  }

  try {
    const review = await db.review.create({
      data: { bookingId, studentId, teacherId: booking.teacherId, rating: input.rating, comment: input.comment },
      select: { rating: true, comment: true },
    });
    return review;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ReviewError(409, "You have already reviewed this class.");
    }
    throw error;
  }
}
