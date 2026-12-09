/**
 * GET    /api/students/reservations/[id]  the student's own reservation (404 for anyone else's)
 * DELETE /api/students/reservations/[id]  give the held slot back
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, getReservation, releaseReservation } from "@repo/live-classes";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    return NextResponse.json({ reservation: await getReservation(auth.user.sub, id) });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error reading reservation", { error });
    return NextResponse.json({ error: "Failed to load reservation" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const before = await getReservation(auth.user.sub, id);
    const result = await releaseReservation({ studentId: auth.user.sub, reservationId: id });
    void invalidateCache(`availability:${before.teacherId}`);
    return NextResponse.json(result);
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error releasing reservation", { error });
    return NextResponse.json({ error: "Failed to release reservation" }, { status: 500 });
  }
}
