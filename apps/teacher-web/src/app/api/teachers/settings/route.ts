import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { TeacherService } from "@/features/teacher/services/teacher-service";
import { CURRENCY_CODES } from "@repo/currency";
import { bookingErrorResponse, isValidTimeZone, saveWeeklyAvailability } from "@repo/live-classes";
import { invalidateCache } from "@/lib/api-cache";
import { z } from "zod";

export const dynamic = "force-dynamic";

const settingsSchema = z.object({
  hourlyRate: z.number().min(0).optional(),
  courseRate: z.number().min(0).optional(),
  currency: z.enum(CURRENCY_CODES).optional(),
  availability: z.array(z.object({
    dayOfWeek: z.number().min(0).max(6),
    startTime: z.string(),
    endTime: z.string(),
  })).optional(),
  /** IANA zone the availability times are written in. */
  timeZone: z.string().max(64).refine(isValidTimeZone, "Unknown time zone").optional(),
  /** Apply an availability change even though it leaves booked classes outside the new hours. */
  acknowledgeConflicts: z.boolean().optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const profile = await TeacherService.getProfileWithSettings(auth.user.sub);
    if (!profile) {
      return NextResponse.json({ message: "Teacher profile not found." }, { status: 404 });
    }
    return NextResponse.json({ profile }, { status: 200 });
  } catch (err) {
    console.error("GET /api/teachers/settings error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const body = await request.json();
    const result = settingsSchema.safeParse(body);
    
    if (!result.success) {
      return NextResponse.json({ message: "Invalid data", errors: result.error.format() }, { status: 400 });
    }
    
    const { hourlyRate, courseRate, currency, availability, timeZone, acknowledgeConflicts } = result.data;

    // Update rates if provided
    if (hourlyRate !== undefined && courseRate !== undefined) {
      await TeacherService.updateRates(auth.user.sub, hourlyRate, courseRate, currency);
    }
    
    // Update availability if provided. It goes through the same service as
    // /api/teachers/availability: validated, serialised with bookings, and
    // refused (409) if it would strand a booked class and was not acknowledged.
    if (availability !== undefined) {
      await saveWeeklyAvailability({
        teacherId: auth.user.sub,
        weekly: availability,
        timeZone,
        acknowledgeConflicts: acknowledgeConflicts === true,
      });
      void invalidateCache(`availability:${auth.user.sub}`);
    }

    return NextResponse.json({ message: "Settings updated successfully" }, { status: 200 });
  } catch (err) {
    const known = bookingErrorResponse(err);
    if (known) return NextResponse.json({ message: known.body.error, ...known.body }, { status: known.status });
    console.error("PUT /api/teachers/settings error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
