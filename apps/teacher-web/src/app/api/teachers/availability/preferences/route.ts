/**
 * PUT /api/teachers/availability/preferences
 *
 * Class length, spacing between slots, buffer, minimum notice, booking window
 * and daily capacity. Fields left out keep their current value. Preferences
 * never remove an existing booking, so nothing here needs acknowledging.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, saveSchedulePreferences } from "@repo/live-classes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }
  if (await rateLimitRedis(auth.user.sub, "teacher-availability-write", { windowMs: 60_000, max: 30 })) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const preferences = await saveSchedulePreferences(auth.user.sub, body);
    void invalidateCache(`availability:${auth.user.sub}`);
    return NextResponse.json({ preferences });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error saving scheduling preferences", { error });
    return NextResponse.json({ error: "Failed to save preferences" }, { status: 500 });
  }
}
