/**
 * POST /api/students/teacher/[id]/reservations
 *   headers: Idempotency-Key: <8-100 chars of A-Z a-z 0-9 _ ->
 *   body:    { classType: "demo" | "<rateId>", slotStart: ISO instant, timeZone: IANA zone }
 *
 * Holds one slot for ten minutes so the student can pay for it. The slot is
 * re-validated against the database under the teacher's calendar lock; if it
 * is gone the answer is 409 SLOT_TAKEN. The price is never read from the
 * request: it is recomputed from the teacher's rate when the booking is paid.
 * Repeating the request with the same key returns the same reservation.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, parseClassType, reserveSlot } from "@repo/live-classes";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }
  if (await rateLimitRedis(auth.user.sub, "reserve-slot", { windowMs: 60_000, max: 20 })) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const classType = parseClassType(body.classType);
  if (!classType.ok) return NextResponse.json({ code: "INVALID_RATE", error: "Choose a class type." }, { status: 400 });
  if (typeof body.slotStart !== "string" || typeof body.timeZone !== "string") {
    return NextResponse.json({ code: "VALIDATION_ERROR", error: "slotStart and timeZone are required." }, { status: 400 });
  }

  try {
    const { id: teacherId } = await params;
    const reservation = await reserveSlot({
      studentId: auth.user.sub,
      teacherId,
      rateId: classType.rateId,
      slotStart: new Date(body.slotStart),
      studentTimeZone: body.timeZone,
      idempotencyKey: request.headers.get("idempotency-key") ?? "",
    });
    // The slot just left everyone else's calendar.
    void invalidateCache(`availability:${teacherId}`);
    return NextResponse.json({ reservation }, { status: 201 });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error reserving slot", { error });
    return NextResponse.json({ error: "Failed to reserve slot" }, { status: 500 });
  }
}
