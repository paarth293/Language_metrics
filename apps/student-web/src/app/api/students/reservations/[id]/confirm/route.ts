/**
 * POST /api/students/reservations/[id]/confirm
 *
 * Pays for the held slot with coins and books the class, atomically. The coins
 * are held against the class (charged later for the minutes actually taught,
 * exactly as every other booking) and the slot becomes unavailable to everyone.
 * Safe to retry: a second call answers with the same booking and moves no
 * coins. Insufficient coins leaves the hold in place so the student can top up.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, confirmReservation } from "@repo/live-classes";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  if (await rateLimitRedis(auth.user.sub, "confirm-reservation", { windowMs: 60_000, max: 20 })) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  try {
    const { id } = await params;
    const result = await confirmReservation({ studentId: auth.user.sub, reservationId: id });
    void invalidateCache(`availability:${result.reservation.teacherId}`);
    void invalidateCache("dashboard:");
    void invalidateCache("discover:");
    return NextResponse.json(
      {
        booking: result.booking,
        reservation: result.reservation,
        replayed: result.replayed,
        message: result.replayed
          ? "This class was already booked."
          : `Class booked with ${result.reservation.teacherName}. ${result.booking?.amountPaid ?? result.reservation.coins} coins are reserved and you are only charged for the minutes you are taught.`,
      },
      { status: result.replayed ? 200 : 201 }
    );
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error confirming reservation", { error });
    return NextResponse.json({ error: "Failed to confirm booking" }, { status: 500 });
  }
}
