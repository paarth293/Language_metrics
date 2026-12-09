import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { TeacherService } from "@/features/teacher/services/teacher-service";

/**
 * GET /api/teachers/earnings[?tz=<minutes east of UTC>]
 * Earnings summary, balances (available / pending / paid out / upcoming),
 * payout history, and coin transactions. Always the signed-in teacher's own.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  const rawTz = new URL(request.url).searchParams.get("tz");
  const tz = rawTz === null ? 0 : Number(rawTz);
  if (!Number.isInteger(tz) || Math.abs(tz) > 14 * 60) {
    return NextResponse.json({ message: "tz must be whole minutes east of UTC, within ±14h." }, { status: 400 });
  }

  try {
    const earnings = await TeacherService.getEarnings(auth.user.sub, tz);
    return NextResponse.json(earnings, { status: 200 });
  } catch (err) {
    console.error("GET /api/teachers/earnings error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
