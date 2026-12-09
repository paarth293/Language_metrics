/**
 * POST /api/students/classes/[id]/reschedule
 *
 * Thin wrapper over `rescheduleClass` in @repo/live-classes: the move is
 * checked by the availability engine under the teacher's calendar lock, the
 * window is measured from the originally booked time, and the new slot is
 * claimed and the old one released in one transaction.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, rescheduleClass } from "@repo/live-classes";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }
  if (await rateLimitRedis(auth.user.sub, "reschedule-class", { windowMs: 60_000, max: 10 })) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  try {
    const { id } = await params;
    const body: unknown = await request.json();
    // `null` and bare values are valid JSON with no newStartTime to read.
    const newStartStr = body && typeof body === "object" ? (body as { newStartTime?: unknown }).newStartTime : undefined;

    if (typeof newStartStr !== "string" || !newStartStr) {
      return NextResponse.json({ error: "New start time is required." }, { status: 400 });
    }

    await rescheduleClass({
      studentId: auth.user.sub,
      sessionId: id,
      newStart: new Date(newStartStr),
    });

    void invalidateCache("dashboard:");
    void invalidateCache("availability:");
    return NextResponse.json({ message: "Class rescheduled successfully." }, { status: 200 });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }
    requestLogger(request).error("Reschedule error", { error });
    return NextResponse.json({ error: "Failed to reschedule class." }, { status: 500 });
  }
}
