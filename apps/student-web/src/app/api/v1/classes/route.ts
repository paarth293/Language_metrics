import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMobileAuth } from "@/lib/auth-mobile";
import {
  BookingListResponseSchema,
  type BookingListResponse,
} from "@repo/api-contracts";
import {
  cancelledBookingWhere,
  effectiveBookingStatus,
  notCalledOffBookingWhere,
} from "@repo/live-classes";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/classes
 *
 * Mobile endpoint for listing authenticated student's booked classes.
 * Requires Bearer token in Authorization header.
 */
export async function GET(request: NextRequest) {
  const auth = await requireMobileAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const filter = url.searchParams.get("filter"); // upcoming, past, cancelled

  try {
    const studentId = auth.user.id;

    const whereClause: Record<string, unknown> = {
      studentId,
    };

    const now = new Date();

    if (filter === "upcoming") {
      whereClause.OR = [
        { status: "PENDING" },
        { status: "CONFIRMED", sessions: { some: { scheduledEnd: { gt: now } } } },
        { status: "CONFIRMED", sessions: { none: {} } },
      ];
      whereClause.AND = notCalledOffBookingWhere;
    } else if (filter === "past") {
      whereClause.OR = [
        { status: "COMPLETED" },
        // `some: {}` because `every` is vacuously true for a booking with no sessions yet.
        { status: "CONFIRMED", sessions: { some: {}, every: { scheduledEnd: { lte: now } } } }
      ];
      whereClause.AND = notCalledOffBookingWhere;
    } else if (filter === "cancelled") {
      whereClause.AND = cancelledBookingWhere;
    }

    const [bookings, total] = await Promise.all([
      db.booking.findMany({
        where: whereClause,
        include: {
          teacher: {
            select: {
              name: true,
              avatarUrl: true,
            },
          },
          student: {
            select: {
              name: true,
            },
          },
          sessions: {
            orderBy: { scheduledStart: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      db.booking.count({ where: whereClause }),
    ]);

    const formattedBookings = bookings.map((b) => {
      const firstSession = b.sessions[0];
      const slotStart = firstSession?.scheduledStart
        ? new Date(firstSession.scheduledStart).toISOString()
        : new Date(b.createdAt).toISOString();
      const slotEnd = firstSession?.scheduledEnd
        ? new Date(firstSession.scheduledEnd).toISOString()
        : new Date(new Date(b.createdAt).getTime() + 60 * 60 * 1000).toISOString();

      return {
        id: b.id,
        sessionId: firstSession?.id ?? null,
        teacherId: b.teacherId,
        teacherName: b.teacher.name,
        teacherAvatarUrl: b.teacher.avatarUrl ?? null,
        studentId: b.studentId,
        studentName: b.student.name,
        slotStart,
        slotEnd,
        status: effectiveBookingStatus(
          b.status as "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED",
          b.sessions
        ),
        coinCost: b.amountPaid,
        meetingUrl: null,
        createdAt: new Date(b.createdAt).toISOString(),
      };
    });

    const responsePayload: BookingListResponse = {
      bookings: formattedBookings,
      total,
    };

    const validated = BookingListResponseSchema.parse(responsePayload);
    return NextResponse.json(validated, { status: 200 });
  } catch (error) {
    console.error("[Mobile API] Classes fetch error:", error);
    return NextResponse.json({ message: "Failed to fetch classes." }, { status: 500 });
  }
}
