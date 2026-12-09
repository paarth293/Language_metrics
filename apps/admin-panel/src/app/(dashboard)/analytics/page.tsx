import { db } from "@repo/database";
import { log } from "@repo/logger";
import { requirePagePermission } from "@/lib/page-guards";
import { AlertTriangle, ArrowDownToLine, TrendingUp, Users, BookOpen, GraduationCap, XCircle, Star, DollarSign } from "lucide-react";
import { formatInr, formatInteger } from "@/lib/format";

export const dynamic = 'force-dynamic';

function inr(paise: number): string {
  return formatInr(paise);
}

interface TopTeacherRow {
  userId: string;
  name: string;
  status: string;
  user: { email: string } | null;
}

interface PopularLanguageRow {
  id: string;
  name: string;
  flagEmoji: string | null;
  _count: { courses: number } | null;
}

export default async function AnalyticsPage() {
  await requirePagePermission("analytics:view");

  let loadError = false;
  let completed: number | null = null;
  let cancelled: number | null = null;
  let totalRevenuePaise: number | null = null;
  let newStudents: number | null = null;
  let students: number | null = null;
  let teachers: number | null = null;
  let activeCourses: number | null = null;
  let avgTeacherRating: number | null = null;
  let topTeachers: TopTeacherRow[] = [];
  let popularLangs: PopularLanguageRow[] = [];

  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    // The database sits behind a single-connection pooler (connection_limit=1), so queries
    // are serialised and every statement costs a full network round trip. All eight scalar
    // metrics are therefore computed in one read-only statement (same filters as the former
    // per-metric Prisma queries) instead of eight, and the two list queries run alongside.
    const [metricRows, topTeacherRows, languageRows] = await Promise.all([
      db.$queryRaw<
        Array<{
          completed: number;
          cancelled: number;
          revenue: bigint;
          new_students: number;
          students: number;
          teachers: number;
          courses: number;
          avg_rating: number | null;
        }>
      >`
        SELECT
          (SELECT COUNT(*) FROM "ClassSession" WHERE "status" = 'COMPLETED')::int AS completed,
          (SELECT COUNT(*) FROM "Booking" WHERE "status" = 'CANCELLED')::int AS cancelled,
          (SELECT COALESCE(SUM("amount"), 0) FROM "Payment" WHERE "status" = 'SUCCESS')::bigint AS revenue,
          (SELECT COUNT(*) FROM "StudentProfile" sp JOIN "User" u ON u."id" = sp."userId" WHERE u."createdAt" >= ${thirtyDaysAgo})::int AS new_students,
          (SELECT COUNT(*) FROM "StudentProfile")::int AS students,
          (SELECT COUNT(*) FROM "TeacherProfile")::int AS teachers,
          (SELECT COUNT(*) FROM "Course" WHERE "published" = true)::int AS courses,
          (SELECT AVG("rating") FROM "Review")::float8 AS avg_rating
      `,
      db.teacherProfile.findMany({
        orderBy: { reviews: { _count: "desc" } },
        take: 5,
        select: {
          userId: true,
          name: true,
          status: true,
          user: {
            select: { email: true },
          },
        },
      }),
      db.language.findMany({
        where: { status: "ACTIVE" },
        include: { _count: { select: { courses: true } } },
        orderBy: { name: "asc" },
      }),
    ]);

    const row = metricRows[0];
    if (!row) throw new Error("analytics metrics query returned no row");
    completed = row.completed;
    cancelled = row.cancelled;
    totalRevenuePaise = Number(row.revenue);
    newStudents = row.new_students;
    students = row.students;
    teachers = row.teachers;
    activeCourses = row.courses;
    avgTeacherRating = row.avg_rating ?? 0;
    topTeachers = topTeacherRows;
    popularLangs = languageRows;
  } catch (error) {
    loadError = true;
    log.error("[analytics] Failed to load analytics data", { error });
  }

  const metrics = [
    { label: "Total Revenue", value: totalRevenuePaise !== null ? inr(totalRevenuePaise) : "—", icon: DollarSign, color: "text-[var(--success)]", bg: "bg-[var(--success-soft)]" },
    { label: "Classes Completed", value: completed !== null ? formatInteger(completed) : "—", icon: TrendingUp, color: "text-[var(--info)]", bg: "bg-[var(--info-soft)]" },
    { label: "Cancellations", value: cancelled !== null ? formatInteger(cancelled) : "—", icon: XCircle, color: "text-[var(--danger)]", bg: "bg-[var(--danger-soft)]" },
    { label: "Active Courses", value: activeCourses !== null ? formatInteger(activeCourses) : "—", icon: BookOpen, color: "text-[var(--brand-gold-text)]", bg: "bg-[var(--lm-teal-soft)]" },
    { label: "Total Students", value: students !== null ? formatInteger(students) : "—", icon: GraduationCap, color: "text-[var(--lm-teal-deep)]", bg: "bg-[var(--lm-teal-soft)]" },
    { label: "New Students (30d)", value: newStudents !== null ? formatInteger(newStudents) : "—", icon: Users, color: "text-[var(--lm-teal-deep)]", bg: "bg-[var(--lm-teal-soft)]" },
    { label: "Total Teachers", value: teachers !== null ? formatInteger(teachers) : "—", icon: Users, color: "text-[var(--lm-amber)]", bg: "bg-[var(--lm-amber-soft)]" },
    { label: "Avg Teacher Rating", value: avgTeacherRating !== null ? (Math.round(avgTeacherRating * 10) / 10).toFixed(1) : "—", icon: Star, color: "text-[var(--lm-amber)]", bg: "bg-[var(--lm-amber-soft)]" },
  ];

  return (
    <div className="mx-auto max-w-[1230px] px-6 pb-4 pt-2 max-[900px]:px-5 max-[640px]:px-4">
      <div className="flex flex-col gap-3 mb-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-1 flex items-center gap-2 text-[11px] font-medium text-[var(--lm-subtle)]">
              <span>Overview</span><span aria-hidden="true">/</span><span className="text-[var(--lm-muted)]">Reports & Analytics</span>
            </div>
            <h1 className="lm-page-title">Reports & Analytics</h1>
            <p className="lm-body-copy mt-1">Revenue, teacher, student, language, and operations insights.</p>
          </div>
          <button className="lm-button-secondary min-h-9 px-4 text-[12px] flex items-center gap-2">
            <ArrowDownToLine size={14} /> Export Report
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 rounded-xl border border-[var(--lm-red)]/30 bg-[var(--lm-red-soft)] px-4 py-3 text-[13px] text-[var(--lm-ink-strong)]"
        >
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[var(--lm-red)]" aria-hidden="true" />
          <div>
            <p className="font-semibold">Unable to load analytics data</p>
            <p className="mt-0.5 text-[12px] text-[var(--lm-muted)]">
              A database error prevented analytics metrics from loading. Please refresh the page or try again shortly.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        {metrics.map((m) => {
          const Icon = m.icon;
          return (
            <div key={m.label} className="lm-panel flex flex-col p-5 hover:shadow-md transition-shadow relative overflow-hidden group">
              <div className="flex items-center justify-between mb-4">
                <p className="text-[11px] font-bold tracking-[0.06em] text-[var(--lm-subtle)] uppercase">{m.label}</p>
                <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${m.bg} ${m.color}`}>
                  <Icon size={16} strokeWidth={2.5} />
                </div>
              </div>
              <h3 className="text-[28px] font-bold tracking-tight text-[var(--lm-ink-strong)]">{m.value}</h3>
              <div className="absolute inset-x-0 bottom-0 h-[3px] bg-gradient-to-r from-transparent via-[var(--lm-line)] to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="lm-panel overflow-hidden">
          <div className="border-b border-[var(--lm-line)] px-5 py-4 bg-[var(--lm-paper-muted)]">
            <h2 className="text-[15px] font-bold tracking-tight text-[var(--lm-ink-strong)]">Top Performing Teachers</h2>
            <p className="mt-1 text-[11px] text-[var(--lm-muted)]">Based on highest number of student reviews.</p>
          </div>
          <div className="p-2">
            {topTeachers.map((t, i) => (
              <div key={t.userId} className="flex items-center justify-between p-4 hover:bg-[var(--lm-hover)] rounded-lg transition-colors group border-b border-[var(--lm-line)] last:border-0">
                <div className="flex items-center gap-4">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--lm-teal-soft)] text-[12px] font-bold text-[var(--lm-teal-deep)] ring-2 ring-[var(--lm-paper)] shadow-sm">
                    {i + 1}
                  </div>
                  <div>
                    <p className="text-[13px] font-bold text-[var(--lm-ink)]">{t.name}</p>
                    <p className="text-[11px] text-[var(--lm-subtle)] mt-0.5">{t.user?.email ?? "—"}</p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lm-paper)] px-2.5 py-1 text-[11px] font-bold text-[var(--lm-muted)] border border-[var(--lm-line)] group-hover:border-[var(--lm-teal)] transition-colors shadow-sm">
                    <Star size={10} className="text-[var(--lm-amber)] fill-[var(--lm-amber)]" /> {t.status}
                  </span>
                </div>
              </div>
            ))}
            {topTeachers.length === 0 && (
              <div className="py-12 text-center">
                <p className="text-[13px] font-bold text-[var(--lm-ink)]">
                  {loadError ? "Teacher rankings unavailable" : "No teachers available"}
                </p>
                <p className="text-[11px] text-[var(--lm-subtle)] mt-1">
                  {loadError ? "Data could not be loaded. Please try refreshing." : "Once teachers are rated, they will appear here."}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="lm-panel overflow-hidden">
          <div className="border-b border-[var(--lm-line)] px-5 py-4 bg-[var(--lm-paper-muted)]">
            <h2 className="text-[15px] font-bold tracking-tight text-[var(--lm-ink-strong)]">Language Distribution</h2>
            <p className="mt-1 text-[11px] text-[var(--lm-muted)]">Active languages and their total published courses.</p>
          </div>
          <div className="p-2">
            {popularLangs.map((l) => {
              const courseCount = l._count?.courses ?? 0;
              return (
                <div key={l.id} className="flex items-center justify-between p-4 hover:bg-[var(--lm-hover)] rounded-lg transition-colors border-b border-[var(--lm-line)] last:border-0">
                  <div className="flex items-center gap-3">
                    <span className="text-xl drop-shadow-sm">{l.flagEmoji ?? "🌐"}</span>
                    <span className="text-[13px] font-bold text-[var(--lm-ink)]">{l.name}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 w-20 bg-[var(--lm-line)] rounded-full overflow-hidden">
                      <div className="h-full bg-[var(--lm-teal)] rounded-full transition-all duration-1000" style={{ width: `${Math.min((courseCount / 10) * 100, 100)}%` }} />
                    </div>
                    <span className="text-[11px] font-semibold text-[var(--lm-muted)] w-14 text-right">{courseCount} courses</span>
                  </div>
                </div>
              );
            })}
            {popularLangs.length === 0 && (
              <div className="py-12 text-center">
                <p className="text-[13px] font-bold text-[var(--lm-ink)]">
                  {loadError ? "Language distribution unavailable" : "No languages configured"}
                </p>
                <p className="text-[11px] text-[var(--lm-subtle)] mt-1">
                  {loadError ? "Data could not be loaded. Please try refreshing." : "Add languages to see their distribution here."}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
