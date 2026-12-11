import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { resolveTeacherTimeZone } from "@repo/live-classes/time-zone";
import { getCoinBalance } from "@repo/database";
import { currentOrNextSession, getJoinWindow } from "@repo/live-classes";

/**
 * GET /api/students/dashboard
 * Returns comprehensive dashboard data for the authenticated student.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  try {
    const userId = auth.user.sub;

    // The three lookups are independent, so they run in parallel: each is a
    // full round trip to the remote database.
    const [profile, bookings, coinBalance] = await Promise.all([
      db.studentProfile.findUnique({
        where: { userId },
        select: {
          name: true,
          languageToLearn: true,
          proficiencyLevel: true,
          avatarUrl: true,
        },
      }),
      db.booking.findMany({
        where: { studentId: userId },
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
          // Only what the stats and the join window read. Prisma runs each
          // relation as its own query and the pool holds one connection, so a
          // relation the response never uses (the review, before) is a wasted
          // round trip on every dashboard load.
          sessions: {
            select: {
              id: true,
              scheduledStart: true,
              scheduledEnd: true,
              actualEnd: true,
              status: true,
            },
            orderBy: { scheduledStart: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      // The balance is read from CoinAccount by primary key, as the wallet does.
      // Summing the whole ledger here made every dashboard load slower as a
      // student's history grew; auditCoinAccounts() keeps the two equal.
      getCoinBalance(userId),
    ]);

    // If no profile yet, return empty defaults so the dashboard still renders
    if (!profile) {
      return NextResponse.json({
        profile: {
          name: "Student",
          languageToLearn: "",
          proficiencyLevel: "",
          avatarUrl: null,
        },
        stats: {
          totalClasses: 0,
          totalHours: 0,
          uniqueTeachers: 0,
          coinBalance: 0,
          monthlyClasses: 0,
          streak: 0,
        },
        upcomingClasses: [],
        recentActivity: [],
      });
    }

    // Calculate stats
    const completedBookings = bookings.filter((b) => b.status === "COMPLETED");
    const totalClasses = completedBookings.reduce(
      (acc, b) => acc + b.sessions.filter((s) => s.status === "COMPLETED").length,
      0
    );
    // Real time spent in completed classes (scheduled length), to one decimal.
    const completedMinutes = completedBookings
      .flatMap((b) => b.sessions)
      .filter((s) => s.status === "COMPLETED")
      .reduce((acc, s) => acc + (s.scheduledEnd.getTime() - s.scheduledStart.getTime()) / 60_000, 0);
    const totalHours = Math.round((completedMinutes / 60) * 10) / 10;
    const uniqueTeachers = new Set(bookings.map((b) => b.teacherId)).size;

    // Upcoming classes (next 7 days)
    const now = new Date();
    // A class stays listed while it is in progress, until its join window
    // closes — previously it vanished on refresh the moment it started.
    // Soonest first, so the dashboard's "next class" really is the next one.
    const upcomingBookings = bookings
      .filter((b) => b.status === "CONFIRMED")
      .map((b) => ({ booking: b, session: currentOrNextSession(b.sessions, now) }))
      .filter((x): x is { booking: typeof x.booking; session: NonNullable<typeof x.session> } => !!x.session)
      .sort((x, y) => x.session.scheduledStart.getTime() - y.session.scheduledStart.getTime())
      .slice(0, 5);

    // Recent activity
    const recentActivity = completedBookings.slice(0, 5).map((b) => ({
      id: b.id,
      teacher: b.teacher.name,
      avatar: b.teacher.avatarUrl,
      type: b.type,
      language: b.teacher.language || b.teacher.languages?.[0] || "Unknown",
      date: b.createdAt.toISOString(),
      amount: b.amountPaid,
    }));

    // Streak calculation
    const completedSessions = bookings
      .flatMap((b) => b.sessions)
      .filter((s) => s.status === "COMPLETED" && s.actualEnd)
      .sort((a, b) => new Date(b.actualEnd!).getTime() - new Date(a.actualEnd!).getTime());

    // Monthly classes
    const monthlyClasses = completedBookings.filter((b) => {
      const sessionDate = b.sessions.find((s) => s.status === "COMPLETED")?.actualEnd;
      if (!sessionDate) return false;
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      return new Date(sessionDate) >= monthStart;
    }).length;

    return NextResponse.json({
      profile: {
        name: profile.name,
        languageToLearn: profile.languageToLearn,
        proficiencyLevel: profile.proficiencyLevel,
        avatarUrl: profile.avatarUrl,
      },
      stats: {
        totalClasses,
        totalHours,
        uniqueTeachers,
        coinBalance: coinBalance.balance,
        monthlyClasses,
        streak: Math.min(completedSessions.length, 30),
      },
      upcomingClasses: upcomingBookings.map(({ booking: b, session: nextSession }) => {
        const joinWindow = getJoinWindow(nextSession);
        return {
          id: b.id,
          sessionId: nextSession.id,
          teacher: b.teacher.name,
          teacherTimeZone: resolveTeacherTimeZone(b.teacher.timeZone),
          avatar: b.teacher.avatarUrl,
          language: b.teacher.language || b.teacher.languages?.[0] || "Unknown",
          type: b.type,
          scheduledStart: nextSession.scheduledStart.toISOString(),
          scheduledEnd: nextSession.scheduledEnd.toISOString(),
          sessionStatus: nextSession.status,
          joinOpensAt: joinWindow.opensAt.toISOString(),
          joinClosesAt: joinWindow.closesAt.toISOString(),
        };
      }),
      recentActivity,
    });
  } catch (err) {
    console.error("GET /api/students/dashboard error:", err);
    return NextResponse.json(
      { message: "Failed to load dashboard data. Please try again." },
      { status: 503, headers: { "Retry-After": "3", "Cache-Control": "no-store" } }
    );
  }
}
