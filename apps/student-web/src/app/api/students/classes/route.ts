import type { Prisma } from "@repo/database";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { resolveTeacherTimeZone } from "@repo/live-classes/time-zone";
import {
  cancelledBookingWhere,
  currentOrNextSession,
  getJoinWindow,
  notCalledOffBookingWhere,
  studentCancelClosesAt,
} from "@repo/live-classes";
import { validateClassesFilter } from "@/lib/validation";
import { stripHtml } from "@/lib/sanitize";

export const dynamic = "force-dynamic";

/**
 * GET /api/students/classes
 * Returns the student's bookings with session details.
 * Supports filtering by status (upcoming, past, cancelled).
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  try {
    const userId = auth.user.sub;
    const url = new URL(request.url);

    const filterValidation = validateClassesFilter(url.searchParams.get("filter"));
    if (!filterValidation.ok) {
      // FIX: an unrecognized `filter` value used to fall through this
      // if/else chain with no status condition applied at all, silently
      // returning EVERY booking (including cancelled/completed ones)
      // instead of the requested subset. Reject it instead.
      return NextResponse.json(
        { message: filterValidation.errors[0], errors: filterValidation.errors },
        { status: 400 }
      );
    }
    const filter = filterValidation.data;

    const now = new Date();

    // Build where clause based on filter
    const where: Prisma.BookingWhereInput = { studentId: userId };

    if (filter === "upcoming") {
      where.OR = [
        { status: "PENDING" },
        { status: "CONFIRMED", sessions: { some: { scheduledEnd: { gt: now } } } }
      ];
      where.AND = notCalledOffBookingWhere;
    } else if (filter === "past") {
      where.OR = [
        { status: "COMPLETED" },
        { status: "CONFIRMED", sessions: { every: { scheduledEnd: { lte: now } } } }
      ];
      where.AND = notCalledOffBookingWhere;
    } else if (filter === "cancelled") {
      where.AND = cancelledBookingWhere;
    }

    const bookings = await db.booking.findMany({
      where,
      include: {
        teacher: {
          select: {
            name: true,
            avatarUrl: true,
            language: true,
            languages: true,
            timeZone: true,
          },
        },
        sessions: {
          select: {
            id: true,
            scheduledStart: true,
            scheduledEnd: true,
            status: true,
            recordingUrl: true,
          },
          orderBy: { scheduledStart: "asc" },
        },
        review: {
          select: { rating: true, comment: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Format response
    const formattedBookings = bookings.map((b) => {
      const completedSessions = b.sessions.filter((s) => s.status === "COMPLETED").length;
      // In progress or next up; kept until its join window closes so a class
      // doesn't vanish from the list the moment it starts.
      const nextSession = currentOrNextSession(b.sessions, now);
      const joinWindow = nextSession ? getJoinWindow(nextSession) : null;
      // Past its join window but not settled yet (the reconcile job settles
      // it). Returned so the card can say the class ended rather than claim
      // nothing was ever scheduled.
      const endedSession = nextSession
        ? undefined
        : [...b.sessions].reverse().find((s) => s.status === "SCHEDULED" || s.status === "ONGOING");

      // When student cancellation closes for this booking. Measured from
      // the booking's FIRST session, because that is the row the cancel
      // route reads, so a button driven by this agrees with the server
      // instead of guessing. null means there is no session yet, which the
      // cancel route treats as cancellable.
      const cancelClosesAt = b.sessions[0]
        ? studentCancelClosesAt(b.sessions[0].scheduledStart).toISOString()
        : null;

      // Determine status for display
      let displayStatus: string = b.status;
      if (nextSession && joinWindow) {
        if (nextSession.status === "ONGOING" || now >= nextSession.scheduledStart) {
          displayStatus = "ONGOING";
        } else if (now >= joinWindow.opensAt) {
          displayStatus = "STARTS_SOON";
        }
      }

      return {
        id: b.id,
        teacher: b.teacher.name,
        teacherTimeZone: resolveTeacherTimeZone(b.teacher.timeZone),
        avatar: b.teacher.avatarUrl,
        language: b.teacher.language || b.teacher.languages?.[0] || "Unknown",
        type: b.type,
        status: displayStatus,
        totalSessions: b.sessions.length,
        cancelClosesAt,
        completedSessions,
        nextSession: nextSession
          ? {
              id: nextSession.id,
              scheduledStart: nextSession.scheduledStart.toISOString(),
              scheduledEnd: nextSession.scheduledEnd.toISOString(),
              status: nextSession.status,
              joinOpensAt: joinWindow!.opensAt.toISOString(),
              joinClosesAt: joinWindow!.closesAt.toISOString(),
            }
          : null,
        endedSession: endedSession
          ? {
              scheduledStart: endedSession.scheduledStart.toISOString(),
              scheduledEnd: endedSession.scheduledEnd.toISOString(),
            }
          : null,
        review: b.review
          ? { rating: b.review.rating, comment: b.review.comment !== null ? stripHtml(b.review.comment) : null }
          : null,
        amountPaid: b.amountPaid,
        createdAt: b.createdAt.toISOString(),
      };
    });

    return NextResponse.json({ bookings: formattedBookings }, { status: 200 });
  } catch (err) {
    console.error("GET /api/students/classes error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
