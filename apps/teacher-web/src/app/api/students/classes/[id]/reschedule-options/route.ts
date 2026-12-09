/**
 * GET /api/students/classes/[id]/reschedule-options
 *
 * The times a student may move a class to: every 15 minutes within an hour of
 * the original time, each marked available only if the teacher is genuinely
 * free then (the class's own current time counts as free).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, listRescheduleOptions } from "@repo/live-classes";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    return NextResponse.json(await listRescheduleOptions({ studentId: auth.user.sub, sessionId: id }));
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error listing reschedule options", { error });
    return NextResponse.json({ error: "Failed to load times" }, { status: 500 });
  }
}
