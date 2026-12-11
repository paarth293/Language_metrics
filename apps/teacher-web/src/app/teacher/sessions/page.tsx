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
import { SelectMenu } from "@repo/ui/SelectMenu";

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

const PAYMENT_LABEL: Record<string, string> = {
  PAID: "Paid",
  HELD: "Payment held",
  SETTLED: "Settled",
  REFUNDED: "Refunded",
};

/** Rows shown before "Show more". */
const PAGE = 10;

type SessionsData = { upcoming: Booking[]; past: Booking[] };

export default function TeacherSessions() {
  // Search and tab outlive a navigation, so coming back from a student's page
  // lands on the list the teacher left, not a reset one.
  const [search, setSearch] = useStickyState("teacher/sessions:search", "");
  const [tab, setTab] = useStickyState<"upcoming" | "past">("teacher/sessions:tab", "upcoming");
  const [status, setStatus] = React.useState("ALL");
  const [limit, setLimit] = React.useState(PAGE);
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
            <SkeletonCard key={i} className="h-[76px]" />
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
      (status === "ALL" || s.status === status) &&
      (s.student.name.toLowerCase().includes(search.toLowerCase()) ||
        s.type.toLowerCase().includes(search.toLowerCase()))
  );
  const narrowed = search.trim() !== "" || status !== "ALL";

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
          onChange={(next) => {
            setTab(next);
            setStatus("ALL");
            setLimit(PAGE);
          }}
          items={[
            { value: "upcoming", label: `Upcoming (${upcoming.length})` },
            { value: "past", label: `Past (${past.length})` },
          ]}
        />
        <SearchField label="Search sessions by student name" placeholder="Search by student name…" value={search} onChange={setSearch} className="flex-1 sm:ml-auto sm:max-w-xs" />
        <SelectMenu
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "ALL", label: "All statuses" },
            ...(tab === "upcoming" ? ["CONFIRMED", "PENDING"] : ["COMPLETED", "CANCELLED"]).map((v) => ({ value: v, label: STATUS_CONFIG[v]!.label })),
          ]}
          className="sm:w-44"
        />
      </div>

      {/* Sessions list */}
      <div role="tabpanel" id={tabPanelId("sessions", tab)} aria-labelledby={tabId("sessions", tab)}>
      {filtered.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center flex flex-col items-center">
            <BookOpen className="w-12 h-12 text-text-subtle mb-4" />
            <p className="font-semibold text-text">
              {narrowed
                ? "No sessions match your search"
                : tab === "upcoming"
                  ? "No upcoming sessions"
                  : "No past sessions"}
            </p>
            <p className="mt-1 max-w-sm text-sm text-text-muted">
              {narrowed
                ? "Try a different name or status, or clear the filters to see everything."
                : tab === "upcoming"
                  ? "When a student books a class with you it will show up here."
                  : "Classes you have taught or that were cancelled are listed here."}
            </p>
            {narrowed ? (
              <Button variant="outline" size="sm" className="mt-4" onClick={() => { setSearch(""); setStatus("ALL"); }}>
                Clear filters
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
        <>
          <ul aria-label="Sessions" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-level-1">
            {filtered.slice(0, limit).map((booking) => {
              const statusConfig = STATUS_CONFIG[booking.status] || STATUS_CONFIG.PENDING!;
              const session = booking.nextSession;
              const joinState = session ? getJoinState(session, now) : "closed";
              const isLive = joinState === "live";
              const joinable = tab === "upcoming" && canJoin(joinState);
              const start = session ? new Date(session.scheduledStart) : null;
              const time = (iso: string) => formatInZone(iso, { hour: "numeric", minute: "2-digit" }, []);
              const details = [
                session && `${time(session.scheduledStart)} – ${time(session.scheduledEnd)} ${zoneOffsetLabel(viewerTimeZone(), session.scheduledStart)}`,
                session && `${Math.round((Date.parse(session.scheduledEnd) - Date.parse(session.scheduledStart)) / 60_000)} min`,
                booking.type === "DEMO" ? "Demo" : booking.type.charAt(0) + booking.type.slice(1).toLowerCase(),
                session?.paymentStatus && PAYMENT_LABEL[session.paymentStatus],
                // Only worth saying for a booking that covers more than one class.
                booking.totalSessions > 1 && `${booking.completedSessions} of ${booking.totalSessions} completed`,
              ].filter(Boolean);

              return (
                <li
                  key={booking.id}
                  className={`flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:flex-nowrap sm:px-5 ${isLive ? "bg-trust/[0.06]" : ""}`}
                >
                  <div className="flex w-12 shrink-0 flex-col items-center rounded-lg bg-surface-inset py-1.5 leading-none" aria-hidden={!start}>
                    {start ? (
                      <>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted">{formatInZone(start, { weekday: "short" }, "en-US")}</span>
                        <span className="lm-figure mt-1 text-[18px] font-bold text-text">{formatInZone(start, { day: "numeric" }, "en-US")}</span>
                        <span className="mt-0.5 text-[10px] font-semibold text-text-muted">{formatInZone(start, { month: "short" }, "en-US")}</span>
                      </>
                    ) : (
                      <Calendar className="my-2 h-4 w-4 text-text-muted" />
                    )}
                  </div>
                  <Avatar
                    src={booking.student.avatarUrl || undefined}
                    alt={booking.student.name}
                    initials={booking.student.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                    size="md"
                    online={isLive}
                    className="hidden shrink-0 sm:block"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-semibold leading-5 text-text">{booking.student.name}</h2>
                    <p className="mt-0.5 text-[13px] leading-5 text-text-muted">
                      {session ? details.join(" · ") : "No session scheduled"}
                    </p>
                    {session && (
                      <OtherZoneTime at={session.scheduledStart} timeZone={booking.student.timeZone} who="student" className="mt-1" />
                    )}
                  </div>
                  {/* Fixed widths so statuses and buttons form two straight columns. */}
                  <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end">
                    <span className="flex sm:w-[104px] sm:justify-center">
                      <span className="lm-status" data-tone={statusConfig.tone}>{statusConfig.label}</span>
                    </span>
                    <span className="flex justify-end sm:w-[176px]">
                      {joinable && session ? (
                        <Button asChild variant="primary" size="sm" className={`w-full ${isLive ? "bg-trust text-trust-on hover:bg-trust-hover" : ""}`}>
                          <Link href={`/live/${session.id}`}>
                            <Video className="mr-1.5 h-4 w-4" /> {isLive ? "Rejoin" : "Join class"}
                          </Link>
                        </Button>
                      ) : tab === "upcoming" && session ? (
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-text-muted">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          Opens{" "}
                          {formatInZone(
                            session.joinOpensAt ?? Date.parse(session.scheduledStart) - 10 * 60_000,
                            { weekday: "short", hour: "numeric", minute: "2-digit" },
                            []
                          )}
                        </span>
                      ) : null}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {filtered.length > limit && (
            <div className="mt-4 text-center">
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({filtered.length - limit} left)
              </Button>
            </div>
          )}
        </>
      )}
      </div>
    </div>
  );
}
