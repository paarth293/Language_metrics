"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  CircleDollarSign,
  Clock,
  Inbox,
  MessageCircle,
  RefreshCw,
  Star,
  UserRound,
  Users,
  Video,
  Wallet,
} from "lucide-react";
import { viewerTimeZone, zoneTitle } from "@repo/localization";
import { OtherZoneTime } from "@repo/ui/locale";
import { cn } from "@/lib/cn";
import { useJsonResource } from "@repo/ui/useResource";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { Button } from "@/components/ui/Button";
import { MetricCard, type MetricTrend } from "@/components/dashboard/MetricCard";
import { Panel, panelLink } from "@/components/dashboard/Panel";
import { EarningsChart, type EarningsPoint } from "@/components/dashboard/EarningsChart";
import { WeekAgenda } from "@/components/dashboard/WeekAgenda";
import { ActivityPanel, type DashboardNotification, type RecentBooking } from "@/components/dashboard/ActivityPanel";
import { ReviewsPanel, type RecentReview } from "@/components/dashboard/ReviewsPanel";
import { ActionCenter, type SetupItem } from "@/components/dashboard/ActionCenter";
import { percentChange, rupees, timeAgo } from "@/components/dashboard/dashboard-utils";
import { useNow } from "@/lib/class-join";
import {
  type ScheduleSession,
  addDays,
  formatTime,
  formatWeekRange,
  getSessionTone,
  initials,
  isSameDay,
  onCalendar,
  startOfCalendarDay,
  startOfWeek,
} from "@/components/schedule/schedule-utils";

type DashboardData = {
  profile: { name: string; status: string; hasAvatar: boolean; hasBio: boolean };
  stats: {
    activeStudents: number;
    pendingBookings: number;
    classesTaught: number;
    averageRating: number;
    totalReviews: number;
    monthEarnings: number;
    availabilitySlots: number;
  };
  weekSessions: ScheduleSession[];
  nextSession: ScheduleSession | null;
  recentBookings: RecentBooking[];
  // Added after the first release of this endpoint; a cached or older payload
  // may not have them, so the page treats each as optional.
  earningsTrend?: EarningsPoint[];
  recentReviews?: RecentReview[];
  ratingBreakdown?: Record<string, number>;
  unreadNotifications?: number;
  notifications?: DashboardNotification[];
};

/** "In 12 min", "Today", "Tomorrow", "Thu 1 Oct" — the clock time is shown separately. */
function startsIn(instant: Date, now: number) {
  const mins = Math.round((instant.getTime() - now) / 60_000);
  if (mins > 0 && mins < 60) return `In ${mins} min`;
  const start = onCalendar(instant);
  if (isSameDay(start, onCalendar(now))) return "Today";
  if (isSameDay(start, addDays(onCalendar(now), 1))) return "Tomorrow";
  return start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const QUICK_LINKS = [
  { label: "Schedule", href: "/teacher/schedule", icon: CalendarDays },
  { label: "Sessions", href: "/teacher/sessions", icon: Inbox },
  { label: "Students", href: "/teacher/students", icon: Users },
  { label: "Messages", href: "/teacher/chat", icon: MessageCircle },
  { label: "Earnings", href: "/teacher/earnings", icon: Wallet },
  { label: "Profile", href: "/teacher/profile", icon: UserRound },
];

export default function TeacherDashboard() {
  const now = useNow();
  const [refreshing, setRefreshing] = useState(false);

  // The week and month this dashboard summarises only move at midnight, so
  // the URL — and therefore the cache key — is stable for the whole day and a
  // revisit is served from cache instead of refetching. "Today" is the date
  // in the zone the teacher chose.
  const dayStamp = onCalendar(now).toDateString();
  const url = useMemo(() => {
    const today = new Date(dayStamp);
    const weekStart = startOfWeek(today);
    const params = new URLSearchParams({
      weekStart: startOfCalendarDay(weekStart).toISOString(),
      weekEnd: startOfCalendarDay(addDays(weekStart, 7)).toISOString(),
      monthStart: startOfCalendarDay(new Date(today.getFullYear(), today.getMonth(), 1)).toISOString(),
      monthEnd: startOfCalendarDay(new Date(today.getFullYear(), today.getMonth() + 1, 1)).toISOString(),
      // Minutes east of UTC, so the server can cut earlier months on local edges.
      tzOffset: String(Math.round((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - startOfCalendarDay(today).getTime()) / 60_000)),
    });
    return `/api/teachers/dashboard?${params}`;
  }, [dayStamp]);

  const { data, error, isStale, updatedAt, refetch } = useJsonResource<DashboardData>(url, {
    staleMs: 30_000,
    pollMs: 60_000,
  });

  const todayDate = onCalendar(now);

  const derived = useMemo(() => {
    if (!data) return null;
    const active = data.weekSessions.filter((s) => getSessionTone(s, now) !== "cancelled");
    const weekStart = startOfWeek(onCalendar(now));
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(weekStart, i);
      return { date, count: active.filter((s) => isSameDay(onCalendar(s.scheduledStart), date)).length };
    });
    const today = active.filter((s) => isSameDay(onCalendar(s.scheduledStart), onCalendar(now)));
    return { active, days, today, weekStart };
  }, [data, now]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  };

  if (error && !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-8 text-center shadow-level-1">
          <AlertCircle className="mx-auto mb-3 h-8 w-8 text-alert" />
          <h2 className="text-[15px] font-bold text-text">We couldn&apos;t load your dashboard</h2>
          <p className="mb-5 mt-1 text-[13px] text-text-muted">Check your connection and try again.</p>
          <Button variant="primary" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }


  if (!data || !derived) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading dashboard">
        <div className="h-14 w-72 animate-pulse rounded-lg bg-surface-inset" />
        <div className="h-9 w-full max-w-xl animate-pulse rounded-full bg-surface-inset" />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="h-[116px] animate-pulse rounded-xl bg-surface-inset lg:col-span-2" />
          <div className="h-[116px] animate-pulse rounded-xl bg-surface-inset" />
        </div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-[132px] animate-pulse rounded-xl bg-surface-inset" />
          ))}
        </div>
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="h-[380px] animate-pulse rounded-xl bg-surface-inset lg:col-span-2" />
          <div className="h-[380px] animate-pulse rounded-xl bg-surface-inset" />
        </div>
      </div>
    );
  }

  const { stats, profile, nextSession, recentBookings } = data;
  const trendPoints = data.earningsTrend ?? [];
  const firstName = profile.name.split(/\s+/)[0] || "there";
  const nextTone = nextSession ? getSessionTone(nextSession, now) : null;
  const nextJoinable = nextTone === "live" || nextTone === "open";
  const nextStarted = !!nextSession && now >= Date.parse(nextSession.scheduledStart);
  const classCount = (n: number) => `${n} class${n === 1 ? "" : "es"}`;

  // Today's progress: finished classes against everything booked for today.
  const todayDone = derived.today.filter((s) => s.status === "COMPLETED").length;
  const todayTotal = derived.today.length;
  const todayLeft = derived.today.filter((s) => {
    const tone = getSessionTone(s, now);
    return tone !== "completed" && tone !== "ended";
  });

  // Earnings against last month. The current month is the last bucket.
  const thisMonth = trendPoints[trendPoints.length - 1]?.earnings ?? stats.monthEarnings;
  const lastMonth = trendPoints.length > 1 ? trendPoints[trendPoints.length - 2]!.earnings : 0;
  const change = percentChange(thisMonth, lastMonth);
  const earningsTrend: MetricTrend | null =
    trendPoints.length < 2
      ? null
      : change === null
        ? thisMonth > 0
          ? { direction: "up", label: "New" }
          : null
        : { direction: change > 0 ? "up" : change < 0 ? "down" : "flat", label: `${Math.abs(change)}%` };

  const setup: SetupItem[] = [
    { id: "photo", label: "Add a profile photo", detail: "Students book teachers they can see", href: "/teacher/profile", done: profile.hasAvatar },
    { id: "bio", label: "Write your bio", detail: "Tell students how you teach", href: "/teacher/profile", done: profile.hasBio },
    { id: "hours", label: "Set working hours", detail: "Students can't see when to book you", href: "/teacher/availability", done: stats.availabilitySlots > 0 },
    {
      id: "verified",
      label: profile.status === "APPROVED" ? "Account verified" : "Account verification",
      detail: profile.status === "REJECTED" ? "Review the feedback on your profile" : "Under review by our team",
      href: "/teacher/profile",
      done: profile.status === "APPROVED",
    },
  ];

  return (
    <div className="space-y-5 pb-10">
      {/* A refresh failed but the numbers below are a real earlier load — say
          so instead of replacing the dashboard with an error card. */}
      {isStale && <StaleDataNotice onRetry={() => void refetch()} updatedAt={updatedAt} />}

      {/* ── Header ─────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-3 sm:items-center">
        <div className="min-w-0">
          <h1 className="lm-page-title truncate">
            {greeting(todayDate.getHours())}, {firstName}
          </h1>
          <p className="mt-1.5 text-[13px] text-text-muted">
            {todayDate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            <span className="mx-2 text-text-subtle" aria-hidden>
              •
            </span>
            <span className="text-text-subtle">{zoneTitle(viewerTimeZone())}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="-mr-2 inline-flex h-11 w-11 items-center justify-center gap-2 rounded-full text-[12px] text-text-muted sm:mr-0 sm:h-10 sm:w-auto sm:px-3 transition-colors hover:bg-surface-inset hover:text-text focus-ring disabled:opacity-60"
            aria-label="Refresh dashboard"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} aria-hidden />
            <span className="hidden sm:inline">{updatedAt ? `Updated ${timeAgo(new Date(updatedAt).toISOString(), now)}` : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* ── Quick links ────────────────────────────────── */}
      <nav aria-label="Quick links" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {QUICK_LINKS.map(({ label, href, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-border-strong bg-surface px-4 text-[13px] font-medium text-text-muted transition-colors hover:border-brand/50 hover:bg-surface-inset hover:text-text focus-ring md:h-9 md:px-3.5"
          >
            <Icon className="h-4 w-4" strokeWidth={1.8} aria-hidden />
            {label}
          </Link>
        ))}
      </nav>

      {/* ── Up next + today ────────────────────────────── */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section
          aria-label="Next class"
          className="relative flex min-h-[116px] flex-col justify-center gap-4 overflow-hidden rounded-xl bg-navy p-5 text-cream shadow-level-2 dark:border dark:border-gold/20 sm:flex-row sm:items-center sm:justify-between lg:col-span-2"
        >
          <div className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-gold/15 blur-3xl" aria-hidden />
          {nextSession && nextTone ? (
            <>
              <div className="relative flex min-w-0 items-center gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-cream/10 text-[14px] font-bold text-gold">
                  {initials(nextSession.student.name)}
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-gold-soft">
                    {nextTone === "live" ? "In progress" : nextStarted ? "Happening now" : "Up next"}
                  </p>
                  <p className="mt-1 flex items-center gap-2 text-[16px] font-semibold leading-5">
                    <span className="truncate">{nextSession.student.name}</span>
                    <span className="shrink-0 rounded-md bg-cream/10 px-1.5 py-0.5 text-[11px] font-bold text-cream/80">
                      {nextSession.student.proficiencyLevel}
                    </span>
                  </p>
                  <p className="mt-1 text-[13px] text-cream/70">
                    {nextStarted
                      ? `Started ${formatTime(onCalendar(nextSession.scheduledStart))} · until ${formatTime(onCalendar(nextSession.scheduledEnd))}`
                      : `${startsIn(new Date(nextSession.scheduledStart), now)} · ${formatTime(onCalendar(nextSession.scheduledStart))} – ${formatTime(onCalendar(nextSession.scheduledEnd))}`}
                  </p>
                  <OtherZoneTime at={nextSession.scheduledStart} timeZone={nextSession.student.timeZone} who="student" inverse className="mt-1" />
                </div>
              </div>
              <div className="relative shrink-0">
                {nextJoinable ? (
                  <Button asChild variant="gold" size="lg" className="w-full sm:w-auto">
                    <Link href={`/live/${nextSession.id}`}>
                      <Video className="h-4 w-4" /> {nextTone === "live" ? "Rejoin class" : "Join class"}
                    </Link>
                  </Button>
                ) : (
                  <span className="flex h-11 items-center justify-center gap-2 rounded-full border border-cream/20 px-4 text-[13px] text-cream/80">
                    <Clock className="h-4 w-4" />
                    Join opens {formatTime(onCalendar(nextSession.joinOpensAt ?? nextSession.scheduledStart))}
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="relative min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-gold-soft">Up next</p>
                <p className="mt-1 text-[16px] font-semibold">No upcoming classes</p>
                <p className="mt-1 text-[13px] text-cream/70">
                  {stats.availabilitySlots === 0 ? "Set your working hours so students can book you." : "New bookings will appear here."}
                </p>
              </div>
              {stats.availabilitySlots === 0 && (
                <Button asChild variant="gold" size="lg" className="relative w-full shrink-0 sm:w-auto">
                  <Link href="/teacher/schedule">
                    <CalendarDays className="h-4 w-4" /> Set working hours
                  </Link>
                </Button>
              )}
            </>
          )}
        </section>

        <section aria-label="Today's progress" className="flex min-h-[116px] flex-col justify-center rounded-xl border border-border bg-surface p-5 shadow-level-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[13px] font-medium text-text-muted">Today&apos;s classes</p>
            <p className="lm-figure text-[22px] font-semibold leading-none text-text">
              {todayDone}
              <span className="text-text-subtle">/{todayTotal}</span>
            </p>
          </div>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-surface-inset"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={todayTotal}
            aria-valuenow={todayDone}
            aria-label="Classes finished today"
          >
            <div className="h-full rounded-full bg-trust transition-[width] duration-500" style={{ width: `${todayTotal ? (todayDone / todayTotal) * 100 : 0}%` }} />
          </div>
          <p className="mt-2.5 text-[12px] text-text-muted">
            {todayTotal === 0
              ? "A free day"
              : todayLeft.length === 0
                ? "All done for today"
                : `${classCount(todayLeft.length)} left · next at ${formatTime(onCalendar(todayLeft[0]!.scheduledStart))}`}
          </p>
        </section>
      </div>

      {/* ── Metrics ────────────────────────────────────── */}
      <section aria-label="This week at a glance" className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          highlight
          icon={CalendarDays}
          label="Classes this week"
          value={derived.active.length}
          helper={`${derived.today.length} today`}
          spark={derived.days.map((d) => d.count)}
        />
        <MetricCard
          icon={Users}
          label="Active students"
          value={stats.activeStudents}
          helper={`${classCount(stats.classesTaught)} taught`}
          accentColor="var(--color-trust)"
          accentBg="var(--color-trust-subtle)"
        />
        <MetricCard
          icon={CircleDollarSign}
          label="Earned this month"
          value={rupees(stats.monthEarnings)}
          helper={earningsTrend ? "vs last month" : "From completed bookings"}
          trend={earningsTrend}
          spark={trendPoints.map((p) => p.earnings)}
        />
        <MetricCard
          icon={Star}
          label="Rating"
          value={stats.averageRating > 0 ? stats.averageRating.toFixed(1) : "—"}
          helper={stats.totalReviews ? `${stats.totalReviews} review${stats.totalReviews === 1 ? "" : "s"}` : "No reviews yet"}
          accentColor="var(--color-brand)"
          accentBg="var(--color-brand-subtle)"
        />
      </section>

      {/* Every row below shares the same two-thirds / one-third split, so the
          right column lines up from the first panel to the last. */}
      <div className="grid gap-5 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="Earnings"
          subtitle="Last 6 months, completed classes"
          action={
            <Link href="/teacher/earnings" className={panelLink}>
              Details <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        >
          {trendPoints.length > 0 ? (
            <EarningsChart points={trendPoints} />
          ) : (
            <p className="rounded-lg bg-surface-inset/60 px-4 py-10 text-center text-[13px] text-text-muted">Earnings will appear here.</p>
          )}
        </Panel>

        <Panel
          title="This week"
          subtitle={`${formatWeekRange(derived.weekStart)} · ${classCount(derived.active.length)}`}
          action={
            <Link href="/teacher/schedule" className={panelLink}>
              Schedule <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        >
          <WeekAgenda sessions={derived.active} weekStart={derived.weekStart} now={now} nextStart={nextSession?.scheduledStart} />
        </Panel>

        <div className="min-w-0 lg:col-span-2 [&>section]:h-full">
          <ActivityPanel
            bookings={recentBookings}
            notifications={data.notifications ?? []}
            unread={data.unreadNotifications ?? 0}
            now={now}
          />
        </div>

        <ActionCenter pending={stats.pendingBookings > 0 ? { count: stats.pendingBookings, href: "/teacher/sessions" } : null} setup={setup} />

        <div className="min-w-0 lg:col-span-3">
          <ReviewsPanel
            average={stats.averageRating}
            total={stats.totalReviews}
            breakdown={data.ratingBreakdown ?? {}}
            reviews={data.recentReviews ?? []}
            now={now}
          />
        </div>
      </div>
    </div>
  );
}
