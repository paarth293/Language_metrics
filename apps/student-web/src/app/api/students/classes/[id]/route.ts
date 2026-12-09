/**
 * GET /api/students/classes/[id]   (id is the class SESSION id)
 *
 * One booked class: when, with whom, what it cost and where the money is.
 * Only the student who booked it can read it; anyone else gets the same 404 as
 * a class that does not exist.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isUuid, resolveTeacherTimeZone } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Class not found." }, { status: 404 });

  try {
    const s = await db.classSession.findFirst({
      where: { id, booking: { studentId: auth.user.sub } },
      select: {
        id: true,
        status: true,
        scheduledStart: true,
        scheduledEnd: true,
        originalStart: true,
        booking: {
          select: {
            id: true,
            type: true,
            status: true,
            amountPaid: true,
            createdAt: true,
            teacher: { select: { userId: true, name: true, avatarUrl: true, language: true, timeZone: true } },
          },
        },
        billing: { select: { status: true, heldCoins: true, chargedCoins: true, refundedCoins: true } },
      },
    });
    if (!s) return NextResponse.json({ error: "Class not found." }, { status: 404 });

    return NextResponse.json({
      class: {
        sessionId: s.id,
        bookingId: s.booking.id,
        status: s.status,
        bookingStatus: s.booking.status,
        type: s.booking.type,
        startAt: s.scheduledStart.toISOString(),
        endAt: s.scheduledEnd.toISOString(),
        originalStartAt: s.originalStart?.toISOString() ?? null,
        durationMinutes: Math.round((s.scheduledEnd.getTime() - s.scheduledStart.getTime()) / 60_000),
        bookedAt: s.booking.createdAt.toISOString(),
        teacher: {
          userId: s.booking.teacher.userId,
          name: s.booking.teacher.name,
          avatarUrl: s.booking.teacher.avatarUrl,
          language: s.booking.teacher.language,
          timeZone: resolveTeacherTimeZone(s.booking.teacher.timeZone),
        },
        payment: {
          // HELD: coins are reserved; SETTLED: charged for minutes taught; REFUNDED: given back.
          status: s.billing?.status ?? "PAID",
          coins: s.booking.amountPaid,
          heldCoins: s.billing?.heldCoins ?? s.booking.amountPaid,
          chargedCoins: s.billing?.chargedCoins ?? 0,
          refundedCoins: s.billing?.refundedCoins ?? 0,
        },
      },
    });
  } catch (error) {
    requestLogger(request).error("Error loading class", { error });
    return NextResponse.json({ error: "Failed to load class" }, { status: 500 });
  }
}
