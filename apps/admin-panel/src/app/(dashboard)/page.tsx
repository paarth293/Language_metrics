import { Download } from "lucide-react";
import { requirePagePermission } from "@/lib/page-guards";
import { getDashboardStats, getRevenueTrend, getLatestPendingTeachers, checkDatabaseHealth } from "@/lib/analytics";
import { formatDate, formatInrCompact, formatInteger } from "@/lib/format";
import { ActionQueue, MetricCard, PlatformPulse, PlatformPulseChart, RecentActivity, SystemHealth, TeacherApprovalTable, actionQueueIcons, type ActivityItem, type DashboardMetric, type HealthMetric, type QueueItem, type TeacherApprovalRow } from "@/components/dashboard";


export const dynamic = "force-dynamic";

type DashboardStats = Awaited<ReturnType<typeof getDashboardStats>>;

const emptyDashboardStats: DashboardStats = {
  totalStudents: 0,
  totalTeachers: 0,
  activeTeachers: 0,
  pendingApprovals: 0,
  totalRevenue: 0,
  commissionEarned: 0,
  pendingPayouts: 0,
  activeCourses: 0,
  completedClasses: 0,
  todayClasses: 0,
  newRegistrations: 0,
  openComplaints: 0,
  cancelledBookings: 0,
  avgRating: 0,
};

async function loadDashboardStats(): Promise<DashboardStats> {
  try {
    return await getDashboardStats();
  } catch {
    return emptyDashboardStats;
  }
}

function buildSnapshot(stats: DashboardStats): ActivityItem[] {
  return [
    {
      id: "teacher-records",
      title: `${formatInteger(stats.totalTeachers)} teacher profiles`,
      detail: `${formatInteger(stats.activeTeachers)} approved · ${formatInteger(stats.pendingApprovals)} awaiting review`,
      category: "People",
      tone: "teal",
    },
    {
      id: "student-records",
      title: `${formatInteger(stats.totalStudents)} student profiles`,
      detail: `${formatInteger(stats.newRegistrations)} new accounts in the last 30 days`,
      category: "People",
      tone: "blue",
    },
    {
      id: "class-schedule",
      title: `${formatInteger(stats.todayClasses)} ${stats.todayClasses === 1 ? "class" : "classes"} scheduled today`,
      detail: `${formatInteger(stats.completedClasses)} completed in total · ${formatInteger(stats.activeCourses)} published courses`,
      category: "Learning",
      tone: "amber",
    },
  ];
}

function buildHealth(dbConnected: boolean, hasRevenue: boolean): HealthMetric[] {
  return [
    { label: "Database connection", value: dbConnected ? "Connected" : "Unreachable", state: dbConnected ? "ok" : "fail" },
    { label: "Dashboard queries", value: dbConnected ? "Ready" : "Failing", state: dbConnected ? "ok" : "fail" },
    { label: "Revenue history", value: hasRevenue ? "Has payments" : "No payments yet", state: hasRevenue ? "ok" : "idle" },
  ];
}

export default async function DashboardPage() {
  await requirePagePermission("dashboard:view");

  const [stats, trend, pendingTeachers, dbConnected] = await Promise.all([
    loadDashboardStats(),
    getRevenueTrend(),
    getLatestPendingTeachers(),
    checkDatabaseHealth()
  ]);

  const hasRevenue = trend.some((point) => (point.currentPaise ?? 0) > 0);
  const preview = !hasRevenue;
  const metrics: DashboardMetric[] = [
    {
      label: "Revenue",
      value: formatInrCompact(stats.totalRevenue),
      helper: "All time · successful payments",
      delta: "Lifetime",
      tone: "teal",
      icon: "revenue",
    },
    {
      label: "Active teachers",
      value: formatInteger(stats.activeTeachers),
      helper: "Approved teacher profiles",
      delta: `${formatInteger(stats.totalTeachers)} total`,
      tone: "default",
      icon: "teachers",
    },
    {
      label: "Pending approvals",
      value: formatInteger(stats.pendingApprovals),
      helper: "Awaiting review",
      delta: stats.pendingApprovals ? "Review needed" : "All clear",
      tone: "amber",
      icon: "approvals",
    },
    {
      label: "Classes today",
      value: formatInteger(stats.todayClasses),
      helper: "Scheduled for today · IST",
      delta: stats.todayClasses ? "Scheduled" : "None today",
      tone: "default",
      icon: "classes",
    },
  ];

  const queue: QueueItem[] = [
    {
      label: "Teacher approvals",
      detail: `${formatInteger(stats.pendingApprovals)} ${stats.pendingApprovals === 1 ? "application" : "applications"} waiting`,
      value: formatInteger(stats.pendingApprovals),
      href: "/teachers?filter=pending",
      tone: "teal",
      icon: actionQueueIcons.approvals,
    },
    {
      label: "Open complaints",
      detail: `${formatInteger(stats.openComplaints)} ${stats.openComplaints === 1 ? "case needs" : "cases need"} a first response`,
      value: formatInteger(stats.openComplaints),
      href: "/complaints",
      tone: "amber",
      icon: actionQueueIcons.complaints,
    },
    {
      label: "Teacher payouts",
      detail: stats.pendingPayouts ? "Pending transfers need review" : "No pending batches",
      value: formatInrCompact(stats.pendingPayouts),
      href: "/payouts",
      tone: "red",
      icon: actionQueueIcons.payouts,
    },
  ];

  const teacherRows: TeacherApprovalRow[] = pendingTeachers.map(t => ({
    userId: t.userId,
    name: t.name,
    email: t.user?.email || "",
    language: t.language || "Not specified",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    status: t.status as any, // Cast to any to align with ApprovalStatus in components
    createdAt: formatDate(t.createdAt),
    href: `/teachers/${t.userId}`
  }));

  const now = new Date();
  const dateLabel = now.toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

  return (
    <div className="mx-auto max-w-[1230px] px-6 pb-8 pt-5 max-[900px]:px-5 max-[640px]:px-4">
      <div className="flex items-end justify-between gap-6 max-[780px]:flex-col max-[780px]:items-start">
        <div>
          <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-2 text-[12px] font-medium text-[var(--text-subtle)]">
            <span>Overview</span><span aria-hidden="true">/</span><span className="text-[var(--text-muted)]" aria-current="page">Dashboard</span>
          </nav>
          <h1 className="lm-page-title">Executive Overview</h1>
          <p className="mt-1 text-[12px] text-[var(--text-subtle)]">{dateLabel} <span className="mx-1" aria-hidden="true">·</span> IST</p>
        </div>
        <div className="flex items-center gap-3 max-[780px]:w-full">
          <button
            type="button"
            disabled
            title="Report export is not available yet"
            className="lm-button-secondary px-4 max-[640px]:flex-1"
          >
            <Download size={15} aria-hidden="true" />
            <span>Export report</span>
          </button>
        </div>
      </div>

      <div className="mt-5">
        <PlatformPulse databaseConnected={dbConnected} hasRevenue={hasRevenue} />
      </div>

      <section aria-label="Priority metrics" className="mt-4 grid grid-cols-4 gap-4 max-[1100px]:grid-cols-2 max-[560px]:grid-cols-1">
        {metrics.map((metric, index) => <MetricCard key={metric.label} metric={metric} index={index} />)}
      </section>

      <div className="mt-4 grid grid-cols-[minmax(0,1.65fr)_minmax(250px,0.85fr)] gap-4 max-[1080px]:grid-cols-1">
        <PlatformPulseChart data={trend} preview={preview} totalRevenue={formatInrCompact(stats.totalRevenue)} />
        <ActionQueue items={queue} />
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1.35fr)_minmax(250px,0.85fr)] gap-4 max-[1080px]:grid-cols-1">
        <RecentActivity items={buildSnapshot(stats)} />
        <SystemHealth metrics={buildHealth(dbConnected, hasRevenue)} />
      </div>

      <div className="mt-4">
        <TeacherApprovalTable rows={teacherRows} pendingCount={stats.pendingApprovals} />
      </div>

      <footer className="mt-6 flex items-center justify-between gap-4 text-[12px] text-[var(--text-subtle)] max-[640px]:flex-col max-[640px]:items-start">
        <span>Language Metrics Admin Portal · Internal operations workspace</span>
      </footer>
    </div>
  );
}
