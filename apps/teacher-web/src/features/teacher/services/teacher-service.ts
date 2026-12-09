import { db } from "@/lib/db";
import type { VerificationStatus } from "@repo/database";
import { currentOrNextSession, getJoinWindow, resolveStoredFileUrls } from "@repo/live-classes";

type DashboardSessionRow = {
  id: string;
  bookingId: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  bookingStatus: string;
  bookingType: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  proficiencyLevel: string;
};

type DashboardRow = {
  activeStudents: number;
  pendingBookings: number;
  classesTaught: number;
  averageRating: number;
  totalReviews: number;
  monthEarnings: number;
  availabilitySlots: number;
  profile: { name: string; status: string; avatarUrl: string | null; hasBio: boolean } | null;
  weekSessions: DashboardSessionRow[];
  upcoming: DashboardSessionRow[];
  recentBookings: Array<{
    id: string;
    status: string;
    type: string;
    amount: number;
    createdAt: string;
    name: string;
    avatarUrl: string | null;
  }>;
  /** Oldest first; the last entry is the current month. */
  earningsTrend: Array<{ monthStart: string; earnings: number; bookings: number }>;
  recentReviews: Array<{
    id: string;
    rating: number;
    comment: string | null;
    createdAt: string;
    name: string;
    avatarUrl: string | null;
  }>;
  /** Star value ("1".."5") to how many reviews gave it; missing stars have no key. */
  ratingBreakdown: Record<string, number>;
  unreadNotifications: number;
  notifications: Array<{ id: string; type: string; title: string; message: string; isRead: boolean; createdAt: string }>;
};

type EarningsTotalsRow = {
  totalEarnings: number;
  totalCommission: number;
  totalStudentPayments: number;
  totalClasses: number;
  monthEarnings: number;
  monthClasses: number;
  weekEarnings: number;
  weekClasses: number;
  todayEarnings: number;
  todayClasses: number;
};

export class TeacherService {
  // ── Profile ──────────────────────────────────────────────────────────────

  static async getProfileByUserId(userId: string) {
    const profile = await db.teacherProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, email: true, createdAt: true } },
        documents: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!profile) return null;
    const documents = await resolveStoredFileUrls(profile.documents, "url");
    return { ...profile, documents, user: { ...profile.user, name: profile.name } };
  }

  static async getProfileWithSettings(userId: string) {
    const profile = await db.teacherProfile.findUnique({
      where: { userId },
      include: { rates: true, availability: true, documents: true, user: { select: { email: true } } },
    });
    if (!profile) return null;
    const { user, ...rest } = profile;
    // Documents may be private references: sign them for their owner.
    const documents = await resolveStoredFileUrls(rest.documents, "url");
    return { ...rest, documents, email: user.email };
  }

  static async updateProfile(userId: string, data: { bio?: string; avatarUrl?: string; demoVideoUrl?: string }) {
    return db.teacherProfile.update({ where: { userId }, data });
  }

  // ── Rates & Availability ─────────────────────────────────────────────────

  /**
   * `currency` is the currency `hourlyRate`/`courseRate` are denominated in
   * (paise of it, same as before — just no longer assumed to be INR paise).
   * Omitting it leaves each rate's existing currency untouched.
   */
  static async updateRates(teacherId: string, hourlyRate: number, courseRate: number, currency?: string) {
    const currencyData = currency ? { currency } : {};
    await db.$transaction([
      db.teacherRate.upsert({
        where: { teacherId_type: { teacherId, type: "HOURLY" } },
        update: { amount: hourlyRate, ...currencyData },
        create: { teacherId, type: "HOURLY", amount: hourlyRate, ...currencyData },
      }),
      db.teacherRate.upsert({
        where: { teacherId_type: { teacherId, type: "COURSE" } },
        update: { amount: courseRate, ...currencyData },
        create: { teacherId, type: "COURSE", amount: courseRate, ...currencyData },
      }),
    ]);
  }

  static async updateAvailability(
    teacherId: string,
    slots: { dayOfWeek: number; startTime: string; endTime: string }[],
    timeZone?: string
  ) {
    await db.$transaction(async (tx) => {
      // The slot times only mean something in the zone they were entered in.
      if (timeZone) {
        await tx.teacherProfile.update({ where: { userId: teacherId }, data: { timeZone } });
      }
      await tx.availabilitySlot.deleteMany({ where: { teacherId } });
      if (slots.length > 0) {
        await tx.availabilitySlot.createMany({
          data: slots.map((s) => ({ teacherId, ...s })),
        });
      }
    });
  }

  // ── Documents ────────────────────────────────────────────────────────────

  static async getDocuments(teacherId: string) {
    return db.teacherDocument.findMany({
      where: { teacherId },
      orderBy: { createdAt: "desc" },
    });
  }

  // ── Dashboard ────────────────────────────────────────────────────────────

  /**
   * Everything the teacher dashboard shows, in ONE SQL statement. The
   * database is reached through a single pooled connection, so a dozen Prisma
   * queries ran one after another (~14s); one round trip keeps it fast.
   * Week/month bounds come from the browser so "this week" matches the
   * teacher's own timezone.
   */
  static async getDashboardData(
    teacherId: string,
    range: { weekStart: Date; weekEnd: Date; monthStart: Date; monthEnd: Date; tzOffsetMinutes?: number }
  ) {
    // Minutes east of UTC, as the browser reports it; 0 means the server clock.
    const tz = range.tzOffsetMinutes ?? 0;
    // Timestamps are stored as UTC without a zone: compare against UTC wall
    // time, and tag outputs as UTC so the client parses them correctly.
    const [row] = await db.$queryRaw<DashboardRow[]>`
      WITH mine AS (
        SELECT b.id, b."studentId", b.status, b.type, b."teacherEarnings", b."createdAt"
          FROM "Booking" b
         WHERE b."teacherId" = ${teacherId}::uuid
      ),
      sessions AS (
        SELECT s.id, s."bookingId", s.status, s."scheduledStart", s."scheduledEnd",
               m.status AS "bookingStatus", m.type AS "bookingType",
               st."userId", st.name, st."avatarUrl", st."proficiencyLevel"
          FROM "ClassSession" s
          JOIN mine m ON m.id = s."bookingId"
          JOIN "StudentProfile" st ON st."userId" = m."studentId"
      )
      SELECT
        (SELECT COUNT(DISTINCT "studentId") FROM mine WHERE status IN ('CONFIRMED', 'COMPLETED'))::int AS "activeStudents",
        (SELECT COUNT(*) FROM mine WHERE status = 'PENDING')::int AS "pendingBookings",
        (SELECT COUNT(*) FROM sessions WHERE status = 'COMPLETED')::int AS "classesTaught",
        (SELECT COALESCE(AVG(rating), 0) FROM "Review" WHERE "teacherId" = ${teacherId}::uuid)::float AS "averageRating",
        (SELECT COUNT(*) FROM "Review" WHERE "teacherId" = ${teacherId}::uuid)::int AS "totalReviews",
        (SELECT COALESCE(SUM("teacherEarnings"), 0) FROM mine
          WHERE status = 'COMPLETED'
            AND "createdAt" >= (${range.monthStart}::timestamptz AT TIME ZONE 'UTC')
            AND "createdAt" <  (${range.monthEnd}::timestamptz AT TIME ZONE 'UTC'))::int AS "monthEarnings",
        (SELECT COUNT(*) FROM "AvailabilitySlot" WHERE "teacherId" = ${teacherId}::uuid)::int AS "availabilitySlots",
        (SELECT json_build_object('name', name, 'status', status, 'avatarUrl', "avatarUrl", 'hasBio', COALESCE(bio, '') <> '')
           FROM "TeacherProfile" WHERE "userId" = ${teacherId}::uuid) AS "profile",
        (SELECT COALESCE(json_agg(x ORDER BY x."scheduledStart"), '[]'::json) FROM (
           SELECT id, "bookingId", status, "scheduledStart" AT TIME ZONE 'UTC' AS "scheduledStart", "scheduledEnd" AT TIME ZONE 'UTC' AS "scheduledEnd",
                  "bookingStatus", "bookingType", "userId", name, "avatarUrl", "proficiencyLevel"
             FROM sessions
            WHERE "scheduledStart" >= (${range.weekStart}::timestamptz AT TIME ZONE 'UTC')
              AND "scheduledStart" <  (${range.weekEnd}::timestamptz AT TIME ZONE 'UTC')
        ) x) AS "weekSessions",
        (SELECT COALESCE(json_agg(x ORDER BY x."scheduledStart"), '[]'::json) FROM (
           SELECT id, "bookingId", status, "scheduledStart" AT TIME ZONE 'UTC' AS "scheduledStart", "scheduledEnd" AT TIME ZONE 'UTC' AS "scheduledEnd",
                  "bookingStatus", "bookingType", "userId", name, "avatarUrl", "proficiencyLevel"
             FROM sessions
            WHERE status IN ('SCHEDULED', 'ONGOING') AND "bookingStatus" <> 'CANCELLED'
              AND "scheduledEnd" > (NOW() AT TIME ZONE 'UTC') - INTERVAL '2 hours'
            ORDER BY "scheduledStart" LIMIT 5
        ) x) AS "upcoming",
        (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC), '[]'::json) FROM (
           SELECT m.id, m.status, m.type, m."teacherEarnings" AS amount, m."createdAt" AT TIME ZONE 'UTC' AS "createdAt",
                  st.name, st."avatarUrl"
             FROM mine m JOIN "StudentProfile" st ON st."userId" = m."studentId"
            ORDER BY m."createdAt" DESC LIMIT 5
        ) x) AS "recentBookings",
        -- Six months of earnings. Month edges are the teacher's LOCAL month
        -- starts: shift to local wall time, truncate to the month, step back
        -- whole months, shift back. Bucket 0 reuses the browser's own month
        -- bounds, so it always equals "monthEarnings".
        (SELECT COALESCE(json_agg(x ORDER BY x."monthStart"), '[]'::json) FROM (
           SELECT b."monthStart" AT TIME ZONE 'UTC' AS "monthStart",
                  COALESCE(SUM(m."teacherEarnings"), 0)::int AS earnings,
                  COUNT(m.id)::int AS bookings
             FROM (
               SELECT CASE WHEN g.n = 0 THEN (${range.monthStart}::timestamptz AT TIME ZONE 'UTC')
                           ELSE date_trunc('month', (${range.monthStart}::timestamptz AT TIME ZONE 'UTC') + make_interval(mins => ${tz}::int))
                                - make_interval(months => g.n) - make_interval(mins => ${tz}::int) END AS "monthStart",
                      CASE WHEN g.n = 0 THEN (${range.monthEnd}::timestamptz AT TIME ZONE 'UTC')
                           WHEN g.n = 1 THEN (${range.monthStart}::timestamptz AT TIME ZONE 'UTC')
                           ELSE date_trunc('month', (${range.monthStart}::timestamptz AT TIME ZONE 'UTC') + make_interval(mins => ${tz}::int))
                                - make_interval(months => g.n - 1) - make_interval(mins => ${tz}::int) END AS "monthEnd"
                 FROM generate_series(0, 5) AS g(n)
             ) b
             LEFT JOIN mine m ON m.status = 'COMPLETED' AND m."createdAt" >= b."monthStart" AND m."createdAt" < b."monthEnd"
            GROUP BY b."monthStart"
        ) x) AS "earningsTrend",
        (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC), '[]'::json) FROM (
           SELECT r.id, r.rating, r.comment, r."createdAt" AT TIME ZONE 'UTC' AS "createdAt", st.name, st."avatarUrl"
             FROM "Review" r JOIN "StudentProfile" st ON st."userId" = r."studentId"
            WHERE r."teacherId" = ${teacherId}::uuid
            ORDER BY r."createdAt" DESC LIMIT 3
        ) x) AS "recentReviews",
        (SELECT COALESCE(json_object_agg(t.rating, t.c), '{}'::json) FROM (
           SELECT rating, COUNT(*)::int AS c FROM "Review" WHERE "teacherId" = ${teacherId}::uuid GROUP BY rating
        ) t) AS "ratingBreakdown",
        (SELECT COUNT(*) FROM "Notification" WHERE "userId" = ${teacherId}::uuid AND "isRead" = false)::int AS "unreadNotifications",
        (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC), '[]'::json) FROM (
           SELECT id, type::text AS type, title, message, "isRead", "createdAt" AT TIME ZONE 'UTC' AS "createdAt"
             FROM "Notification" WHERE "userId" = ${teacherId}::uuid
            ORDER BY "createdAt" DESC LIMIT 4
        ) x) AS "notifications"
    `;

    const toSession = (s: DashboardSessionRow) => {
      const window = getJoinWindow({ scheduledStart: new Date(s.scheduledStart), scheduledEnd: new Date(s.scheduledEnd) });
      return {
        id: s.id,
        status: s.status,
        scheduledStart: s.scheduledStart,
        scheduledEnd: s.scheduledEnd,
        joinOpensAt: window.opensAt.toISOString(),
        joinClosesAt: window.closesAt.toISOString(),
        booking: { id: s.bookingId, status: s.bookingStatus, type: s.bookingType },
        student: { userId: s.userId, name: s.name, avatarUrl: s.avatarUrl, proficiencyLevel: s.proficiencyLevel },
      };
    };

    const next = currentOrNextSession(
      row.upcoming.map((s) => ({ ...s, scheduledStart: new Date(s.scheduledStart), scheduledEnd: new Date(s.scheduledEnd) }))
    );
    const nextRow = next ? row.upcoming.find((s) => s.id === next.id) : undefined;

    return {
      profile: {
        name: row.profile?.name ?? "Teacher",
        status: row.profile?.status ?? "PENDING",
        hasAvatar: !!row.profile?.avatarUrl,
        hasBio: !!row.profile?.hasBio,
      },
      stats: {
        activeStudents: row.activeStudents,
        pendingBookings: row.pendingBookings,
        classesTaught: row.classesTaught,
        averageRating: row.averageRating,
        totalReviews: row.totalReviews,
        monthEarnings: row.monthEarnings,
        availabilitySlots: row.availabilitySlots,
      },
      weekSessions: row.weekSessions.map(toSession),
      nextSession: nextRow ? toSession(nextRow) : null,
      recentBookings: row.recentBookings,
      earningsTrend: row.earningsTrend,
      recentReviews: row.recentReviews,
      ratingBreakdown: row.ratingBreakdown,
      unreadNotifications: row.unreadNotifications,
      notifications: row.notifications,
    };
  }

  // ── Students ─────────────────────────────────────────────────────────────

  static async getStudents(teacherId: string) {
    const now = new Date();
    // Only the columns the loop below reads. This used to be `include` of the
    // whole student row, every column of every session (room names, egress
    // ids, recording URLs) and the whole review, for every booking the
    // teacher ever had. Session order does not matter here: the loop only
    // counts and takes a min/max. Booking order does: the last review seen
    // wins, so `updatedAt desc` is kept as it was.
    const bookings = await db.booking.findMany({
      where: { teacherId, status: { in: ["CONFIRMED", "COMPLETED"] } },
      select: {
        studentId: true,
        teacherEarnings: true,
        student: { select: { userId: true, name: true, avatarUrl: true, proficiencyLevel: true } },
        sessions: { select: { status: true, scheduledStart: true } },
        review: { select: { rating: true, comment: true } },
      },
      orderBy: { updatedAt: "desc" },
    });

    // Group by student
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const studentMap = new Map<string, any>();
    for (const booking of bookings) {
      const sid = booking.studentId;
      if (!studentMap.has(sid)) {
        studentMap.set(sid, {
          id: booking.student.userId,
          name: booking.student.name,
          avatar: booking.student.avatarUrl,
          level: booking.student.proficiencyLevel,
          totalClasses: 0,
          completedClasses: 0,
          upcomingClasses: 0,
          totalSpent: 0,
          lastClassDate: null as Date | null,
          nextClassDate: null as Date | null,
          rating: null as number | null,
          reviewComment: null as string | null,
          joinedAt: booking.student.userId,
        });
      }
      const s = studentMap.get(sid);
      s.totalClasses += booking.sessions.length;
      s.completedClasses += booking.sessions.filter((x) => x.status === "COMPLETED").length;
      for (const x of booking.sessions) {
        if (x.status === "CANCELLED") continue;
        const d = new Date(x.scheduledStart);
        if (d <= now) {
          if (!s.lastClassDate || d > s.lastClassDate) s.lastClassDate = d;
        } else if (x.status === "SCHEDULED") {
          s.upcomingClasses += 1;
          if (!s.nextClassDate || d < s.nextClassDate) s.nextClassDate = d;
        }
      }
      s.totalSpent += booking.teacherEarnings;
      if (booking.review) {
        s.rating = booking.review.rating;
        s.reviewComment = booking.review.comment;
      }
    }

    return Array.from(studentMap.values()).sort(
      (a, b) => (b.lastClassDate?.getTime() || 0) - (a.lastClassDate?.getTime() || 0)
    );
  }

  // ── Earnings ─────────────────────────────────────────────────────────────

  static async getEarnings(teacherId: string) {
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    // Three round trips instead of six. The database is reached through one
    // pooled connection per instance, so every query runs after the last: the
    // four booking aggregates (lifetime, month, week, today) used to be four
    // statements over the same rows and are now one scan with FILTER clauses.
    // Sums are cast to float8, not int: a lifetime total in paise passes 2^31
    // (about ₹21M) long before it nears the 2^53 a JS number holds exactly.
    // Bounds are compared as UTC wall time, as in getDashboardData.
    const [[totals], monthlyPayouts, recentTransactions] = await Promise.all([
      db.$queryRaw<EarningsTotalsRow[]>`
        SELECT
          COALESCE(SUM("teacherEarnings"), 0)::float8   AS "totalEarnings",
          COALESCE(SUM("commissionAmount"), 0)::float8  AS "totalCommission",
          COALESCE(SUM("amountPaid"), 0)::float8        AS "totalStudentPayments",
          COUNT(*)::int                                 AS "totalClasses",
          COALESCE(SUM("teacherEarnings") FILTER (WHERE "createdAt" >= (${monthStart}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 AS "monthEarnings",
          (COUNT(*) FILTER (WHERE "createdAt" >= (${monthStart}::timestamptz AT TIME ZONE 'UTC')))::int                              AS "monthClasses",
          COALESCE(SUM("teacherEarnings") FILTER (WHERE "createdAt" >= (${weekStart}::timestamptz AT TIME ZONE 'UTC')), 0)::float8  AS "weekEarnings",
          (COUNT(*) FILTER (WHERE "createdAt" >= (${weekStart}::timestamptz AT TIME ZONE 'UTC')))::int                               AS "weekClasses",
          COALESCE(SUM("teacherEarnings") FILTER (WHERE "createdAt" >= (${todayStart}::timestamptz AT TIME ZONE 'UTC')), 0)::float8 AS "todayEarnings",
          (COUNT(*) FILTER (WHERE "createdAt" >= (${todayStart}::timestamptz AT TIME ZONE 'UTC')))::int                              AS "todayClasses"
        FROM "Booking"
        WHERE "teacherId" = ${teacherId}::uuid AND status = 'COMPLETED'
      `,

      // Payout history
      db.payout.findMany({
        where: { teacherId },
        orderBy: { createdAt: "desc" },
        take: 12,
      }),

      // Recent coin transactions
      db.coinTransaction.findMany({
        where: { userId: teacherId },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ]);

    return {
      summary: {
        totalEarnings: totals.totalEarnings,
        totalCommission: totals.totalCommission,
        totalStudentPayments: totals.totalStudentPayments,
        totalClasses: totals.totalClasses,
        thisMonth: {
          earnings: totals.monthEarnings,
          classes: totals.monthClasses,
        },
        thisWeek: {
          earnings: totals.weekEarnings,
          classes: totals.weekClasses,
        },
        today: {
          earnings: totals.todayEarnings,
          classes: totals.todayClasses,
        },
      },
      payouts: monthlyPayouts.map((p) => ({
        id: p.id,
        amount: p.amount,
        status: p.status,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        transactionRef: p.transactionRef,
        createdAt: p.createdAt,
      })),
      transactions: recentTransactions.map((t) => ({
        id: t.id,
        type: t.type,
        amount: t.amount,
        description: t.description,
        createdAt: t.createdAt,
      })),
    };
  }

  // ── Notifications ────────────────────────────────────────────────────────

  static async getNotifications(teacherId: string, limit = 50) {
    return db.notification.findMany({
      where: { userId: teacherId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  static async markNotificationRead(teacherId: string, notificationId: string) {
    return db.notification.updateMany({
      where: { id: notificationId, userId: teacherId },
      data: { isRead: true },
    });
  }

  static async markAllNotificationsRead(teacherId: string) {
    return db.notification.updateMany({
      where: { userId: teacherId, isRead: false },
      data: { isRead: true },
    });
  }

  // ── Admin helpers ────────────────────────────────────────────────────────

  static async findById(id: string) {
    return db.teacherProfile.findUnique({ where: { userId: id } });
  }

  static async listTeachersForAdmin(status?: VerificationStatus) {
    const teachers = await db.teacherProfile.findMany({
      where: status ? { status } : undefined,
      include: { user: { select: { id: true, email: true, createdAt: true } } },
      orderBy: { createdAt: "desc" },
    });

    const mappedTeachers = teachers.map((t) => ({
      ...t,
      user: { ...t.user, name: t.name },
    }));

    const counts = await db.teacherProfile.groupBy({
      by: ["status"],
      _count: { _all: true },
    });

    const summary: Record<string, number> = { PENDING: 0, APPROVED: 0, REJECTED: 0, INTERVIEW_SCHEDULED: 0, total: 0 };
    for (const c of counts) {
      summary[c.status] = c._count._all;
      summary.total += c._count._all;
    }

    return { teachers: mappedTeachers, summary };
  }

  static async updateVerificationStatus(id: string, status: VerificationStatus) {
    const profile = await db.teacherProfile.update({
      where: { userId: id },
      data: { status },
      include: { user: { select: { id: true, email: true, createdAt: true } } },
    });
    return { ...profile, user: { ...profile.user, name: profile.name } };
  }
}

export default TeacherService;
