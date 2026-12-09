/**
 * GET /api/teachers/availability   the signed-in teacher's weekly hours, time zone,
 *                                  scheduling preferences and upcoming one-off date changes
 * PUT /api/teachers/availability   replace the weekly hours (and optionally the time zone)
 *
 * The teacher id always comes from the session, never from the request, so a
 * teacher can only ever read or change their own schedule. A change that would
 * leave a booked class outside the new hours is refused with 409
 * SCHEDULE_CONFLICT and the list of classes; resend with
 * `acknowledgeConflicts: true` to apply it. Booked classes are never cancelled
 * by a schedule edit.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, getTeacherAvailability, saveWeeklyAvailability } from "@repo/live-classes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await getTeacherAvailability(auth.user.sub));
  } catch (error) {
    requestLogger(request).error("Error loading availability", { error });
    return NextResponse.json({ error: "Failed to load availability" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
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
    const saved = await saveWeeklyAvailability({
      teacherId: auth.user.sub,
      weekly: body.availability,
      timeZone: body.timeZone,
      acknowledgeConflicts: body.acknowledgeConflicts === true,
    });
    void invalidateCache(`availability:${auth.user.sub}`);
    void invalidateCache("discover:");
    return NextResponse.json(saved);
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error saving availability", { error });
    return NextResponse.json({ error: "Failed to save availability" }, { status: 500 });
  }
}
