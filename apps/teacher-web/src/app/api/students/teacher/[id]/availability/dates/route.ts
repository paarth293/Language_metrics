/**
 * GET /api/students/teacher/[id]/availability/dates
 *   ?classType=demo|<rateId>&tz=<student IANA zone>[&from=YYYY-MM-DD&to=YYYY-MM-DD]
 *
 * The dates (in the STUDENT's calendar) on which this teacher has at least one
 * bookable slot for that class type. The answer comes from the availability
 * engine in @repo/live-classes, the same code that validates the booking, and
 * is cached for a few seconds. A cached answer is a convenience, never a
 * promise: reserving a slot re-checks everything against the database.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { withCache } from "@/lib/api-cache";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import {
  addDaysToDateKey,
  bookingErrorResponse,
  isDateKey,
  isValidTimeZone,
  listBookableDates,
  localDateKey,
  parseClassType,
} from "@repo/live-classes";

export const runtime = "nodejs";

const DEFAULT_DAYS = 60;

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
  if (!classType.ok) return NextResponse.json({ code: "INVALID_RATE", error: "Choose a class type." }, { status: 400 });
  if (!isValidTimeZone(tz)) return NextResponse.json({ code: "INVALID_SLOT", error: "Unrecognised time zone." }, { status: 400 });

  const today = localDateKey(new Date(), tz);
  const from = q.get("from") ?? today;
  const to = q.get("to") ?? addDaysToDateKey(from, DEFAULT_DAYS);
  if (!isDateKey(from) || !isDateKey(to)) {
    return NextResponse.json({ code: "INVALID_SLOT", error: "Dates must look like 2026-12-14." }, { status: 400 });
  }

  try {
    return await withCache(
      `availability:${teacherId}:dates:${classType.rateId ?? "demo"}:${tz}:${from}:${to}`,
      10_000,
      async () => NextResponse.json(await listBookableDates({ teacherId, rateId: classType.rateId, studentTimeZone: tz }, from, to))
    );
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error listing available dates", { error });
    return NextResponse.json({ error: "Failed to load availability" }, { status: 500 });
  }
}
