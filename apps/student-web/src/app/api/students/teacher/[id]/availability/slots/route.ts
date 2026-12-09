/**
 * GET /api/students/teacher/[id]/availability/slots
 *   ?classType=demo|<rateId>&tz=<student IANA zone>&date=YYYY-MM-DD[&excludeSessionId=<id>]
 *
 * The bookable slots on one date (the student's calendar date), as UTC
 * instants. Only slots the engine confirms: never booked, held, blocked,
 * outside the teacher's hours, past, or too soon.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { withCache } from "@/lib/api-cache";
import { db } from "@/lib/db";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, isDateKey, isUuid, isValidTimeZone, listBookableSlots, parseClassType } from "@repo/live-classes";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  if (await rateLimitRedis(auth.user.sub, "availability-read", { windowMs: 60_000, max: 120 })) {
    return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429 });
  }

  const { id: teacherId } = await params;
  const q = request.nextUrl.searchParams;
  const classType = parseClassType(q.get("classType"));
  const tz = q.get("tz") ?? "";
  const date = q.get("date") ?? "";
  if (!classType.ok) return NextResponse.json({ code: "INVALID_RATE", error: "Choose a class type." }, { status: 400 });
  if (!isValidTimeZone(tz)) return NextResponse.json({ code: "INVALID_SLOT", error: "Unrecognised time zone." }, { status: 400 });
  if (!isDateKey(date)) return NextResponse.json({ code: "INVALID_SLOT", error: "Choose a valid date." }, { status: 400 });

  // Reschedule view: the student's own class must be theirs, or the "free"
  // time it frees up would leak another student's schedule.
  const excludeSessionId = q.get("excludeSessionId") ?? undefined;
  if (excludeSessionId !== undefined && !isUuid(excludeSessionId)) {
    return NextResponse.json({ code: "SESSION_NOT_FOUND", error: "Class session not found." }, { status: 404 });
  }

  try {
    if (excludeSessionId) {
      const own = await db.classSession.findFirst({
        where: { id: excludeSessionId, booking: { studentId: auth.user.sub, teacherId } },
        select: { id: true },
      });
      if (!own) return NextResponse.json({ code: "SESSION_NOT_FOUND", error: "Class session not found." }, { status: 404 });
      // Per-student answer: never cached.
      return NextResponse.json(
        await listBookableSlots({ teacherId, rateId: classType.rateId, studentTimeZone: tz, excludeSessionId }, date)
      );
    }
    return await withCache(
      `availability:${teacherId}:slots:${classType.rateId ?? "demo"}:${tz}:${date}`,
      10_000,
      async () => NextResponse.json(await listBookableSlots({ teacherId, rateId: classType.rateId, studentTimeZone: tz }, date))
    );
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error listing available slots", { error });
    return NextResponse.json({ error: "Failed to load availability" }, { status: 500 });
  }
}
