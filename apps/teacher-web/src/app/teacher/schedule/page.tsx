"use client";

import React, { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  List,
  Loader2,
  Settings2,
  Timer,
  Users,
  Video,
} from "lucide-react";
import { viewerTimeZone, zoneTitle } from "@repo/localization";
import { OtherZoneTime } from "@repo/ui/locale";
import { cn } from "@/lib/cn";
import { isDateBlocked, type DateException } from "@repo/live-classes/availability";
import { localDateKey } from "@repo/live-classes/time-zone";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { MetricCard } from "@/components/dashboard/MetricCard";
import { formatCount } from "@/lib/format";
import { useNow } from "@/lib/class-join";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { WeekGrid } from "@/components/schedule/WeekGrid";
import { ListView } from "@/components/schedule/ListView";
import { AvailabilitySummary, DayAgenda } from "@/components/schedule/ScheduleSidebar";
import {
  type AvailabilitySlot,
  type ScheduleSession,
  TONE_LABEL,
  TONE_STYLES,
  addDays,
  dayKey,
  formatDuration,
  formatRelativeStart,
  formatTime,
  formatWeekRange,
  getHourRange,
  getSessionTone,
  onCalendar,
  sessionMinutes,
  startOfCalendarDay,
  startOfWeek,
} from "@/components/schedule/schedule-utils";

type View = "week" | "list";

const SMALL_SCREEN = "(max-width: 767px)";
function useIsSmallScreen() {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(SMALL_SCREEN);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(SMALL_SCREEN).matches,
    () => false
  );
}

export default function TeacherSchedule() {
  // Ticks so Join buttons and the "now" line stay current without a reload.
  const now = useNow();

  // Kept across navigations so returning to the schedule lands on the week
  // the teacher was looking at.
  const [weekOffset, setWeekOffset] = useStickyState("teacher/schedule:weekOffset", 0);
  const weekStart = useMemo(() => addDays(startOfWeek(onCalendar(new Date())), weekOffset * 7), [weekOffset]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekKey = dayKey(weekStart);

  const [toast, setToast] = useState<string | null>(null);

  const [selectedDay, setSelectedDay] = useState(() => onCalendar(new Date()));
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const isSmallScreen = useIsSmallScreen();
  const [chosenView, setChosenView] = useStickyState<View | null>("teacher/schedule:view", null);
  const view: View = chosenView ?? (isSmallScreen ? "list" : "week");

  // ── Data ──────────────────────────────────────────────────────────────
  // One cache key per week, so paging back to a week already seen is instant
  // and a response for a week the teacher has left can never land on screen.
  // A key change shows that week's own state and never carries the
  // previous week's classes over, which would be wrong rather than stale.
  const url = useMemo(() => {
    const params = new URLSearchParams({
      from: startOfCalendarDay(weekStart).toISOString(),
      to: startOfCalendarDay(addDays(weekStart, 7)).toISOString(),
    });
    return `/api/teachers/schedule?${params}`;
  }, [weekStart]);

  const week = useJsonResource<{
    sessions: ScheduleSession[];
    availability: AvailabilitySlot[];
    exceptions?: DateException[];
    holds?: { id: string; startAt: string; endAt: string }[];
    timeZone?: string;
  }>(
    url,
    { staleMs: 30_000, pollMs: 60_000 }
  );

  const sessions = useMemo(() => week.data?.sessions ?? [], [week.data]);
  const isFetching = week.isRevalidating;
  const loadError = week.error !== undefined && week.data === undefined;
  // Working hours ride along with every week's response (they are edited on the
  // Availability page). null until the first response lands, so an empty "not
  // set" state never flashes while fetching.
  const loadedAvailability = week.data?.availability ?? null;
  const availability = useMemo(() => loadedAvailability ?? [], [loadedAvailability]);
  const loadedWeek = week.data ? weekKey : null;

  // ── Derived ───────────────────────────────────────────────────────────
  const weekSessions = useMemo(
    () => (loadedWeek === weekKey ? sessions : []),
    [sessions, loadedWeek, weekKey]
  );

  const sessionsByDay = useMemo(() => {
    const map = new Map<string, ScheduleSession[]>();
    for (const s of weekSessions) {
      const key = dayKey(onCalendar(s.scheduledStart));
      const list = map.get(key);
      if (list) list.push(s);
      else map.set(key, [s]);
    }
    for (const list of map.values()) list.sort((a, b) => Date.parse(a.scheduledStart) - Date.parse(b.scheduledStart));
    return map;
  }, [weekSessions]);

  const hourRange = useMemo(() => getHourRange(weekSessions, availability), [weekSessions, availability]);

  const stats = useMemo(() => {
    const active = weekSessions.filter((s) => getSessionTone(s, now) !== "cancelled");
    const upcoming = active
      .filter((s) => ["live", "open", "soon", "upcoming", "pending"].includes(getSessionTone(s, now)))
      .sort((a, b) => Date.parse(a.scheduledStart) - Date.parse(b.scheduledStart));
    return {
      classes: active.length,
      minutes: active.reduce((n, s) => n + sessionMinutes(s), 0),
      students: new Set(active.map((s) => s.student.userId)).size,
      next: upcoming.find((s) => getSessionTone(s, now) === "live") ?? upcoming[0] ?? null,
    };
  }, [weekSessions, now]);

  const weekIsPast = startOfCalendarDay(addDays(weekStart, 7)).getTime() <= now;

  // ── Actions ───────────────────────────────────────────────────────────
  const goToWeek = (offset: number) => {
    setWeekOffset(offset);
    const today = onCalendar(new Date());
    setSelectedDay(offset === 0 ? today : addDays(startOfWeek(today), offset * 7));
    setSelectedSessionId(null);
  };

  const selectSession = (s: ScheduleSession) => {
    setSelectedDay(onCalendar(s.scheduledStart));
    setSelectedSessionId(s.id);
  };

  // The cancel itself is the row's business; refetching the week is ours, so
  // the class disappears from the grid and the agenda at once rather than
  // waiting out the 60-second poll.
  const onClassCancelled = useCallback(() => {
    void week.refetch();
    setToast("Class cancelled. The student has been notified.");
    setTimeout(() => setToast(null), 3000);
  }, [week]);

  const initialLoading = loadedWeek === null && !loadError;
  const selectedDaySessions = sessionsByDay.get(dayKey(selectedDay)) ?? [];

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title="Schedule"
        description="See who you're teaching and when, and keep your hours up to date."
        actions={
          <Button asChild>
            <Link href="/teacher/availability">
              <Settings2 className="mr-2 h-4 w-4" aria-hidden="true" /> Availability
            </Link>
          </Button>
        }
      />

      {/* ── Week at a glance ─────────────────────────── */}
      {loadedWeek !== weekKey && !loadError ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4" aria-busy="true" aria-label="Loading week summary">
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonCard key={i} className="h-[150px]" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          <NextUpTile session={stats.next} now={now} weekIsPast={weekIsPast} />
          <MetricCard icon={CalendarDays} label="Classes" value={formatCount(stats.classes)} helper="this week" accentColor="var(--color-brand)" accentBg="var(--color-brand-subtle)" />
          <MetricCard icon={Timer} label="Teaching" value={stats.minutes ? formatDuration(stats.minutes) : "0h"} helper="booked" accentColor="var(--color-brand)" accentBg="var(--color-brand-subtle)" />
          <MetricCard icon={Users} label="Students" value={formatCount(stats.students)} helper={stats.students === 1 ? "learner" : "learners"} accentColor="var(--color-trust)" accentBg="var(--color-trust-subtle)" />
        </div>
      )}

      <WeekNotices days={days} exceptions={week.data?.exceptions ?? []} holds={week.data?.holds ?? []} timeZone={week.data?.timeZone} />

      {/* ── Calendar + sidebar ───────────────────────── */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="lm-panel p-0 overflow-hidden" aria-label="Calendar">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 sm:px-5">
            <div className="flex items-center gap-1">
              <IconButton label="Previous week" onClick={() => goToWeek(weekOffset - 1)}>
                <ChevronLeft className="h-4 w-4" />
              </IconButton>
              <IconButton label="Next week" onClick={() => goToWeek(weekOffset + 1)}>
                <ChevronRight className="h-4 w-4" />
              </IconButton>
            </div>
            <h2 className="font-display text-[17px] font-bold tracking-[-0.01em] text-text sm:text-[18px]">
              {formatWeekRange(weekStart)}
            </h2>
            {weekOffset !== 0 && (
              <button
                type="button"
                onClick={() => goToWeek(0)}
                className="min-h-9 rounded-full border border-border-strong px-3.5 text-[13px] font-semibold text-text-secondary transition-colors hover:border-brand/50 hover:text-brand focus-ring"
              >
                Today
              </button>
            )}
            {isFetching && !initialLoading && <Loader2 className="h-4 w-4 animate-spin text-text-muted" aria-label="Refreshing week" />}

            <Tabs
              label="Calendar view"
              idPrefix="schedule-view"
              value={view}
              onChange={setChosenView}
              className="ml-auto"
              items={[
                { value: "week", label: "Week", icon: LayoutGrid },
                { value: "list", label: "List", icon: List },
              ]}
            />
          </div>

          {/* Body */}
          {loadError && loadedWeek !== weekKey ? (
            <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
              <AlertCircle className="h-8 w-8 text-alert" />
              <p className="text-[15px] font-semibold text-text">We couldn&apos;t load this week</p>
              <Button variant="outline" size="sm" onClick={() => void week.refetch()}>
                Try again
              </Button>
            </div>
          ) : initialLoading || loadedWeek !== weekKey ? (
            <div className="space-y-3 p-5" aria-busy="true" aria-label="Loading calendar">
              <Skeleton className="h-[76px] rounded-xl" />
              <Skeleton className="h-[560px] rounded-xl" />
            </div>
          ) : view === "week" ? (
            <div role="tabpanel" id={tabPanelId("schedule-view", "week")} aria-labelledby={tabId("schedule-view", "week")}>
              <WeekGrid
                days={days}
                sessionsByDay={sessionsByDay}
                availability={availability}
                hourRange={hourRange}
                now={now}
                selectedDay={selectedDay}
                selectedSessionId={selectedSessionId}
                onSelectDay={(d) => {
                  setSelectedDay(d);
                  setSelectedSessionId(null);
                }}
                onSelectSession={selectSession}
              />
              <Legend />
            </div>
          ) : (
            <div role="tabpanel" id={tabPanelId("schedule-view", "list")} aria-labelledby={tabId("schedule-view", "list")}>
              <ListView days={days} sessionsByDay={sessionsByDay} now={now} selectedSessionId={selectedSessionId} onCancelled={onClassCancelled} />
            </div>
          )}
        </section>

        <aside className="space-y-6">
          {view === "week" && (
            <DayAgenda
              day={selectedDay}
              sessions={selectedDaySessions}
              availability={availability}
              availabilityLoading={loadedAvailability === null}
              now={now}
              selectedSessionId={selectedSessionId}
              onCancelled={onClassCancelled}
            />
          )}
          <AvailabilitySummary
            availability={availability}
            loading={loadedAvailability === null}
            now={now}
            editHref="/teacher/availability"
          />
        </aside>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-text px-4 py-2.5 text-[13px] font-semibold text-bg shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-200"
        >
          <CheckCircle2 className="h-4 w-4 text-trust" /> {toast}
        </div>
      )}
    </div>
  );
}

// ── Small pieces ─────────────────────────────────────────────────────────

/**
 * What changes this week's availability beyond the weekly hours: days the
 * teacher blocked, and bookings that are being paid for right now. Without
 * this the week grid would show those days as open.
 */
function WeekNotices({
  days,
  exceptions,
  holds,
  timeZone,
}: {
  days: Date[];
  exceptions: DateException[];
  holds: { id: string; startAt: string; endAt: string }[];
  timeZone?: string;
}) {
  const keys = days.map((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  const blocked = keys.filter((k) => isDateBlocked(k, exceptions));
  const changed = keys.filter((k) => !blocked.includes(k) && exceptions.some((e) => e.date === k));
  const pending = timeZone
    ? holds.filter((h) => keys.includes(localDateKey(new Date(h.startAt), timeZone))).length
    : holds.length;
  if (blocked.length === 0 && changed.length === 0 && pending === 0) return null;
  const label = (k: string) => new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px]" aria-label="Availability changes this week">
      {blocked.map((k) => (
        <span key={k} className="rounded-full border border-danger/30 bg-danger/[0.07] px-3 py-1 font-semibold text-danger">
          {label(k)} blocked
        </span>
      ))}
      {changed.map((k) => (
        <span key={k} className="rounded-full border border-border-strong bg-surface-inset px-3 py-1 font-semibold text-text-secondary">
          {label(k)} has custom hours
        </span>
      ))}
      {pending > 0 && (
        <span className="rounded-full border border-gold/40 bg-gold/10 px-3 py-1 font-semibold text-text">
          {pending} pending {pending === 1 ? "booking" : "bookings"} (held while a student pays)
        </span>
      )}
      <Link href="/teacher/availability" className="font-semibold text-brand hover:underline focus-ring rounded">
        Manage
      </Link>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-border-strong text-text-muted transition-colors hover:border-brand/50 hover:bg-brand-subtle hover:text-brand focus-ring sm:h-9 sm:w-9"
    >
      {children}
    </button>
  );
}

function NextUpTile({ session, now, weekIsPast }: { session: ScheduleSession | null; now: number; weekIsPast: boolean }) {
  const tone = session ? getSessionTone(session, now) : null;
  const joinable = tone === "live" || tone === "open";
  const started = !!session && now >= Date.parse(session.scheduledStart);

  return (
    <article className="lm-panel bg-navy text-cream overflow-hidden border-none relative flex flex-col justify-between p-6 shadow-md dark:border dark:border-gold/20">
      <div
        className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-gold/20 blur-3xl"
        aria-hidden
      />
      <div className="relative flex items-center justify-between mb-4">
        <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-cream/80 leading-tight">
          {tone === "live" ? "In progress" : started ? "Happening now" : "Up next"}
        </h2>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-cream/10 text-gold">
          <Clock size={16} strokeWidth={1.8} />
        </span>
      </div>

      {session && tone ? (
        <div className="relative flex flex-col gap-4 mt-auto">
          <div>
            <p className="font-display text-[22px] font-bold leading-tight truncate">{session.student.name}</p>
            <p className="mt-1.5 text-[13px] font-medium text-cream/80">
              {started
                ? `Started ${formatTime(onCalendar(session.scheduledStart))} · until ${formatTime(onCalendar(session.scheduledEnd))}`
                : formatRelativeStart(new Date(session.scheduledStart), now)}
            </p>
            <OtherZoneTime at={session.scheduledStart} timeZone={session.student.timeZone} who="student" inverse className="mt-1" />
          </div>
          {joinable ? (
            <Button asChild variant="gold" size="sm" className="w-full text-[13px] h-9">
              <Link href={`/live/${session.id}`}>
                <Video className="mr-2 h-4 w-4" /> {tone === "live" ? "Rejoin class" : "Join class"}
              </Link>
            </Button>
          ) : (
            tone === "pending" && (
              <span className="self-start rounded-full border border-cream/30 bg-cream/10 px-3 py-1 text-[12px] font-semibold text-cream">Pending</span>
            )
          )}
        </div>
      ) : (
        <div className="relative flex flex-col mt-auto">
          <p className="font-display text-[22px] font-bold leading-tight">{weekIsPast ? "Week complete" : "All clear"}</p>
          <p className="mt-1.5 text-[13px] font-medium text-cream/80">
            {weekIsPast ? "Nothing left to teach this week." : "No upcoming classes this week."}
          </p>
        </div>
      )}
    </article>
  );
}

function Legend() {
  const items = (["upcoming", "soon", "live", "pending", "completed", "cancelled"] as const).map((t) => ({
    tone: t,
    label: t === "upcoming" ? "Scheduled" : TONE_LABEL[t],
  }));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-3 text-[12px] text-text-muted">
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm border-l-2 border-trust/30 bg-trust/[0.12]" /> Working hours
      </span>
      {items.map(({ tone, label }) => (
        <span key={tone} className="flex items-center gap-1.5">
          <span className={cn("h-3 w-1 rounded-full", TONE_STYLES[tone].bar)} /> {label}
        </span>
      ))}
      <span className="ml-auto flex items-center gap-1.5 text-text-muted">
        <Clock className="h-3 w-3" /> Times in {zoneTitle(viewerTimeZone())}
      </span>
    </div>
  );
}
