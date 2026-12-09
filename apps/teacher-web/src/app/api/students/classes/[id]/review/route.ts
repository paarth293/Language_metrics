/**
 * POST /api/students/classes/[id]/review   { rating: 1-5, comment?: string }
 *
 * A student reviews a class they took. The rules (verified class only, one
 * review per booking, plain-text comment) live in @repo/live-classes
 * reviews.ts. teacher-web serves the same student screens and has an
 * identical copy of this route; keep the two the same.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { rateLimitRedis } from "@/lib/rate-limit";
import { ReviewError, isUuid, parseReviewInput, submitBookingReview } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  if (await rateLimitRedis(auth.user.sub, "review-booking", { windowMs: 60_000, max: 10 })) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  const { id: bookingId } = await context.params;
  if (!isUuid(bookingId)) return NextResponse.json({ error: "Booking not found." }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const review = await submitBookingReview(bookingId, auth.user.sub, parseReviewInput(body));
    return NextResponse.json({ review }, { status: 201 });
  } catch (error) {
    if (error instanceof ReviewError) return NextResponse.json({ error: error.message }, { status: error.status });
    requestLogger(request).error("POST /api/students/classes/[id]/review failed", { bookingId, error });
    return NextResponse.json({ error: "Could not save your review. Please try again." }, { status: 500 });
  }
}
