/**
 * POST /api/teachers/availability/exceptions
 *   { date: "2026-12-25", kind: "BLOCK" | "EXTRA" | "ONLY",
 *     startTime?: "14:00", endTime?: "16:00",      // omit both to block the whole day
 *     reason?: "HOLIDAY" | "LEAVE" | "OTHER", note?: string,
 *     acknowledgeConflicts?: boolean }
 *
 * A one-off change to one date. It never edits the recurring weekly hours.
 * BLOCK removes time, EXTRA adds a window, ONLY replaces that day's weekly
 * hours; BLOCK always wins. If it would strand a booked class the answer is
 * 409 SCHEDULE_CONFLICT with the classes, and nothing is saved until the
 * request is repeated with `acknowledgeConflicts: true`.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { addAvailabilityException, bookingErrorResponse } from "@repo/live-classes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }
  if (await rateLimitRedis(auth.user.sub, "teacher-availability-write", { windowMs: 60_000, max: 30 })) {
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

  try {
    const { acknowledgeConflicts, ...exception } = body;
    const created = await addAvailabilityException({
      teacherId: auth.user.sub,
      exception,
      acknowledgeConflicts: acknowledgeConflicts === true,
    });
    void invalidateCache(`availability:${auth.user.sub}`);
    return NextResponse.json({ exception: created }, { status: 201 });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error adding availability exception", { error });
    return NextResponse.json({ error: "Failed to save date change" }, { status: 500 });
  }
}
