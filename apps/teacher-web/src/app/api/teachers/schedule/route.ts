import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { currentOrNextSession, getJoinWindow, resolveTeacherTimeZone } from "@repo/live-classes";

export const dynamic = "force-dynamic";

const MAX_RANGE_MS = 62 * 24 * 60 * 60 * 1000;

type RangeSessionRow = {
  id: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  bookingId: string;
  bookingStatus: string;
  bookingType: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  proficiencyLevel: string;
  studentTimeZone: string | null;
};
type AvailabilityRow = { dayOfWeek: number; startTime: string; endTime: string };
type ExceptionRow = { id: string; date: string; kind: string; startMinute: number | null; endMinute: number | null; reason: string | null; note: string | null };
type HoldRow = { id: string; startAt: string; endAt: string };

export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const teacherId = auth.user.sub;

    const now = new Date();

    // Range mode: every session in [from, to), for the calendar view.
    const url = new URL(request.url);
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    if (fromParam || toParam) {
      const from = new Date(fromParam ?? "");
      const to = new Date(toParam ?? "");
      if (
        Number.isNaN(from.getTime()) ||
        Number.isNaN(to.getTime()) ||
        to <= from ||
        to.getTime() - from.getTime() > MAX_RANGE_MS
      ) {
        return NextResponse.json({ message: "Invalid date range." }, { status: 400 });
      }

      // One statement for the week's classes and the working hours: the DB is
      // reached through a single pooled connection, so every extra query
      // (and every Prisma `include`) is another full round trip.
      const [row] = await db.$queryRaw<[{ sessions: RangeSessionRow[]; availability: AvailabilityRow[]; exceptions: ExceptionRow[]; holds: HoldRow[]; timeZone: string | null }]>`
        SELECT
          (SELECT COALESCE(json_agg(x ORDER BY x."scheduledStart"), '[]'::json) FROM (
             SELECT s.id, s.status,
                    s."scheduledStart" AT TIME ZONE 'UTC' AS "scheduledStart",
                    s."scheduledEnd" AT TIME ZONE 'UTC' AS "scheduledEnd",
                    b.id AS "bookingId", b.status AS "bookingStatus", b.type AS "bookingType",
                    st."userId", st.name, st."avatarUrl", st."proficiencyLevel", st."timeZone" AS "studentTimeZone"
               FROM "ClassSession" s
               JOIN "Booking" b ON b.id = s."bookingId"
               JOIN "StudentProfile" st ON st."userId" = b."studentId"
              WHERE b."teacherId" = ${teacherId}::uuid
                AND s."scheduledStart" >= (${from}::timestamptz AT TIME ZONE 'UTC')
                AND s."scheduledStart" <  (${to}::timestamptz AT TIME ZONE 'UTC')
          ) x) AS sessions,
          (SELECT COALESCE(json_agg(json_build_object('dayOfWeek', "dayOfWeek", 'startTime', "startTime", 'endTime', "endTime")), '[]'::json)
             FROM "AvailabilitySlot" WHERE "teacherId" = ${teacherId}::uuid) AS availability,
          (SELECT COALESCE(json_agg(json_build_object(
                    'id', "id", 'date', to_char("date", 'YYYY-MM-DD'), 'kind', "kind",
                    'startMinute', "startMinute", 'endMinute', "endMinute", 'reason', "reason", 'note', "note")), '[]'::json)
             FROM "AvailabilityException"
            WHERE "teacherId" = ${teacherId}::uuid
              AND "date" BETWEEN ((${from}::timestamptz AT TIME ZONE 'UTC')::date - 1) AND ((${to}::timestamptz AT TIME ZONE 'UTC')::date + 1)) AS exceptions,
          (SELECT COALESCE(json_agg(json_build_object(
                    'id', r."id", 'startAt', r."startAt" AT TIME ZONE 'UTC', 'endAt', r."endAt" AT TIME ZONE 'UTC')), '[]'::json)
             FROM "SlotReservation" r
            WHERE r."teacherId" = ${teacherId}::uuid AND r."status" = 'HELD'
              AND r."expiresAt" > (${now}::timestamptz AT TIME ZONE 'UTC')
              AND r."startAt" < (${to}::timestamptz AT TIME ZONE 'UTC')
              AND r."endAt" > (${from}::timestamptz AT TIME ZONE 'UTC')) AS holds,
          (SELECT "timeZone" FROM "TeacherProfile" WHERE "userId" = ${teacherId}::uuid) AS "timeZone"
      `;

      return NextResponse.json(
        {
          sessions: row.sessions.map((s) => {
            const window = getJoinWindow({ scheduledStart: new Date(s.scheduledStart), scheduledEnd: new Date(s.scheduledEnd) });
            return {
              id: s.id,
              status: s.status,
              scheduledStart: s.scheduledStart,
              scheduledEnd: s.scheduledEnd,
              joinOpensAt: window.opensAt,
              joinClosesAt: window.closesAt,
              booking: { id: s.bookingId, status: s.bookingStatus, type: s.bookingType },
              student: { userId: s.userId, name: s.name, avatarUrl: s.avatarUrl, proficiencyLevel: s.proficiencyLevel, timeZone: s.studentTimeZone },
            };
          }),
          availability: row.availability,
          // One-off date changes, other students' temporary holds, and the zone the
          // weekly hours are written in, so the calendar can show every kind of time.
          exceptions: row.exceptions,
          holds: row.holds,
          timeZone: resolveTeacherTimeZone(row.timeZone),
        },
        { status: 200 }
      );
    }

    // Fetch all classes for the teacher. Only the columns the response below
    // reads: this used to pull every Booking column and every ClassSession
    // column (room names, egress ids, recording URLs, billing fields) for
    // every class the teacher ever had.
    const allBookings = await db.booking.findMany({
      where: { teacherId },
      select: {
        id: true,
        status: true,
        type: true,
        student: { select: { userId: true, name: true, avatarUrl: true, proficiencyLevel: true, timeZone: true } },
        sessions: {
          select: { id: true, status: true, scheduledStart: true, scheduledEnd: true, billing: { select: { status: true } } },
          orderBy: { scheduledStart: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const mappedBookings = allBookings.map((booking) => {
      // The next session that can still be joined. A class stays here until
      // its join window closes (scheduled end + grace), not just its end —
      // otherwise a class running a few minutes over vanished mid-lesson.
      const nextSession = currentOrNextSession(booking.sessions, now);
      const joinWindow = nextSession ? getJoinWindow(nextSession) : null;

      return {
        id: booking.id,
        status: booking.status,
        type: booking.type,
        student: booking.student,
        nextSession: nextSession && joinWindow ? {
          id: nextSession.id,
          status: nextSession.status,
          scheduledStart: nextSession.scheduledStart,
          scheduledEnd: nextSession.scheduledEnd,
          // HELD: the student's coins are reserved for this class; SETTLED: paid out
          // for the minutes taught; REFUNDED: given back. Older classes with no
          // billing row were paid up front.
          paymentStatus: nextSession.billing?.status ?? "PAID",
          joinOpensAt: joinWindow.opensAt,
          joinClosesAt: joinWindow.closesAt,
        } : null,
        totalSessions: booking.sessions.length,
        completedSessions: booking.sessions.filter(s => s.status === "COMPLETED").length,
      };
    });

    const past = mappedBookings.filter(b => b.status === "COMPLETED" || b.status === "CANCELLED" || (!b.nextSession && b.status !== "PENDING"));
    const upcoming = mappedBookings.filter(b => !(b.status === "COMPLETED" || b.status === "CANCELLED" || (!b.nextSession && b.status !== "PENDING")));

    return NextResponse.json({ upcoming, past }, { status: 200 });

  } catch (err) {
    console.error("GET /api/teachers/schedule error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
