"use client";

import { formatInZone, viewerTimeZone, zoneOffsetLabel } from "@repo/localization";
import { OtherZoneTime } from "@repo/ui/locale";
import React from "react";
import Link from "next/link";
import { BookOpen, Video, Clock, CheckCircle2, XCircle, AlertCircle, Calendar } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { canJoin, getJoinState, useNow } from "@/lib/class-join";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";

type Booking = {
  id: string;
  status: string;
  type: string;
  student: {
    userId: string;
    name: string;
    avatarUrl: string | null;
    proficiencyLevel: string;
    timeZone?: string | null;
  };
  nextSession: {
    id: string;
    status: string;
    scheduledStart: string;
    scheduledEnd: string;
    paymentStatus?: string;
    joinOpensAt?: string;
    joinClosesAt?: string;
  } | null;
  totalSessions: number;
  completedSessions: number;
};

const STATUS_CONFIG: Record<string, { label: string; tone: string; icon: typeof Clock }> = {
  PENDING: { label: "Pending", tone: "pending", icon: Clock },
  CONFIRMED: { label: "Confirmed", tone: "info", icon: Calendar },
  COMPLETED: { label: "Completed", tone: "success", icon: CheckCircle2 },
  CANCELLED: { label: "Cancelled", tone: "danger", icon: XCircle },
};

const PAYMENT_LABEL: Record<string, { label: string; tone: string }> = {
  PAID: { label: "Paid", tone: "success" },
  HELD: { label: "Paid · held", tone: "success" },
  SETTLED: { label: "Settled", tone: "success" },
  REFUNDED: { label: "Refunded", tone: "neutral" },
};

type SessionsData = { upcoming: Booking[]; past: Booking[] };

export default function TeacherSessions() {
  // Search and tab outlive a navigation, so coming back from a student's page
  // lands on the list the teacher left, not a reset one.
  const [search, setSearch] = useStickyState("teacher/sessions:search", "");
  const [tab, setTab] = useStickyState<"upcoming" | "past">("teacher/sessions:tab", "upcoming");
  // Ticks so Join appears the moment the window opens, without a reload.
  const now = useNow();

  const { data, error, isLoading, isStale, updatedAt, refetch } =
    useJsonResource<SessionsData>("/api/teachers/schedule", { staleMs: 30_000 });

  const upcoming = data?.upcoming ?? [];
  const past = data?.past ?? [];

  // A skeleton shaped like the list, only while there is nothing at all to show.
  if (isLoading) {
    return (
      <div className="flex w-full flex-col gap-6 pb-16" aria-busy="true" aria-label="Loading sessions">
        <div>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-3 h-5 w-64" />
        </div>
        <Skeleton className="h-11 w-full sm:max-w-md" />
        <div className="space-y-3">
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonCard key={i} className="h-[104px]" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Card className="w-full max-w-sm">
          <CardContent className="flex flex-col items-center p-8 text-center">
            <AlertCircle className="mb-3 h-8 w-8 text-alert" aria-hidden="true" />
            <h2 className="text-[15px] font-bold text-text">We couldn&apos;t load your sessions</h2>
            <p className="mb-5 mt-1 text-[13px] text-text-muted">Check your connection and try again.</p>
            <Button variant="primary" onClick={() => void refetch()}>Try again</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const startOf = (b: (typeof upcoming)[number]) =>
    b.nextSession ? Date.parse(b.nextSession.scheduledStart) : Number.POSITIVE_INFINITY;
  const allSessions = tab === "upcoming" ? [...upcoming].sort((a, b) => startOf(a) - startOf(b)) : past;
  const filtered = allSessions.filter(
    (s) =>
      s.student.name.toLowerCase().includes(search.toLowerCase()) ||
      s.type.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex flex-col gap-6 pb-16 w-full">
      {isStale && <StaleDataNotice onRetry={() => void refetch()} updatedAt={updatedAt} />}

      <PageHeader title="Sessions" description={`${upcoming.length} upcoming · ${past.length} past sessions`} />

      {/* Tabs & search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Tabs
          label="Session list"
          idPrefix="sessions"
          value={tab}
          onChange={setTab}
          items={[
            { value: "upcoming", label: `Upcoming (${upcoming.length})` },
            { value: "past", label: `Past (${past.length})` },
          ]}
        />
        <SearchField label="Search sessions by student name" placeholder="Search by student name…" value={search} onChange={setSearch} className="flex-1 sm:max-w-xs" />
      </div>

      {/* Sessions list */}
      <div role="tabpanel" id={tabPanelId("sessions", tab)} aria-labelledby={tabId("sessions", tab)}>
      {filtered.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center flex flex-col items-center">
            <BookOpen className="w-12 h-12 text-text-subtle mb-4" />
            <p className="font-semibold text-text">
              {search.trim()
                ? "No sessions match your search"
                : tab === "upcoming"
                  ? "No upcoming sessions"
                  : "No past sessions"}
            </p>
            <p className="mt-1 max-w-sm text-sm text-text-muted">
              {search.trim()
                ? "Try a different name, or clear the search to see everything."
                : tab === "upcoming"
                  ? "When a student books a class with you it will show up here."
                  : "Classes you have taught or that were cancelled are listed here."}
            </p>
            {search.trim() ? (
              <Button variant="outline" size="sm" className="mt-4" onClick={() => setSearch("")}>
                Clear search
              </Button>
            ) : (
              tab === "upcoming" && (
                <Button asChild variant="outline" size="sm" className="mt-4">
                  <Link href="/teacher/availability">Review your working hours</Link>
                </Button>
              )
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((booking) => {
            const statusConfig = STATUS_CONFIG[booking.status] || STATUS_CONFIG.PENDING;
            const session = booking.nextSession;
            const joinState = session ? getJoinState(session, now) : "closed";
            const isLive = joinState === "live";
            const joinable = tab === "upcoming" && canJoin(joinState);

            return (
              <Card
                key={booking.id}
                className={`overflow-hidden transition-all ${
                  isLive ? "border-trust ring-1 ring-trust/40 shadow-level-2" : ""
                }`}
              >
                <CardContent className="p-0 sm:flex items-center">
                  <div className="p-5 flex-1 flex items-center gap-4">
                    <Avatar
                      src={booking.student.avatarUrl || undefined}
                      alt={booking.student.name}
                      initials={booking.student.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                      size="lg"
                      online={isLive}
                      className="shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="truncate text-[15px] font-semibold text-text">{booking.student.name}</h2>
                        <span className="lm-status" data-tone={statusConfig.tone}>
                          {statusConfig.label}
                        </span>
                        <span className="lm-status" data-tone={booking.type === "DEMO" ? "warning" : "neutral"}>
                          {booking.type.charAt(0) + booking.type.slice(1).toLowerCase()}
                        </span>
                        {session?.paymentStatus && PAYMENT_LABEL[session.paymentStatus] && (
                          <span className="lm-status" data-tone={PAYMENT_LABEL[session.paymentStatus]!.tone}>
                            {PAYMENT_LABEL[session.paymentStatus]!.label}
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-text-muted mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {session
                            ? formatInZone(session.scheduledStart, { weekday: "short", month: "short", day: "numeric" }, "en-US")
                            : "No session scheduled"}
                        </span>
                        {session && (
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {formatInZone(session.scheduledStart, { hour: "2-digit", minute: "2-digit" }, [])} –{" "}
                            {formatInZone(session.scheduledEnd, { hour: "2-digit", minute: "2-digit" }, [])}{" "}
                            {zoneOffsetLabel(viewerTimeZone(), session.scheduledStart)}
                            <span className="text-text-subtle">
                              {" "}
                              · {Math.round((Date.parse(session.scheduledEnd) - Date.parse(session.scheduledStart)) / 60_000)} min
                            </span>
                          </span>
                        )}
                      </div>
                      {session && (
                        <OtherZoneTime at={session.scheduledStart} timeZone={booking.student.timeZone} who="student" className="mt-1" />
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-stretch justify-center gap-2 border-t border-border bg-surface-inset/60 p-5 sm:w-[210px] sm:shrink-0 sm:self-stretch sm:border-l sm:border-t-0">
                    <div className="text-center text-xs text-text-muted">
                      {booking.completedSessions} of {booking.totalSessions} completed
                    </div>

                    {joinable && session ? (
                      <Button
                        asChild
                        variant="primary"
                        className={`w-full ${isLive ? "bg-trust hover:bg-trust-hover text-trust-on" : ""}`}
                      >
                        <Link href={`/live/${session.id}`}>
                          <Video className="w-4 h-4 mr-1.5" /> {isLive ? "Rejoin" : "Join class"}
                        </Link>
                      </Button>
                    ) : tab === "upcoming" && session ? (
                      <div className="flex h-11 items-center justify-center gap-1.5 rounded-pill border border-dashed border-border-strong px-3 text-[13px] font-medium text-text-muted">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          Opens{" "}
                          {formatInZone(
                            session.joinOpensAt ?? Date.parse(session.scheduledStart) - 10 * 60_000,
                            { weekday: "short", hour: "numeric", minute: "2-digit" },
                            []
                          )}
                        </span>
                      </div>
                    ) : (
                      <div className="flex h-11 items-center justify-center rounded-pill bg-surface-inset px-3 text-[13px] font-medium text-text-muted">
                        {booking.status === "COMPLETED" ? "Completed" : booking.status === "CANCELLED" ? "Cancelled" : "Ended"}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      </div>
    </div>
  );
}
