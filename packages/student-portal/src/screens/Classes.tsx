"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarClock, CalendarPlus, CalendarX2, CheckCircle2, History, Loader2, Star, Video, XCircle } from "lucide-react";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { invalidateResource } from "@repo/ui/resource-cache";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { Button } from "@repo/ui/Button";
import { cn } from "@repo/ui/cn";
import { OtherZoneTime } from "@repo/ui/locale";
import { formatInZone, viewerTimeZone, zoneOffsetLabel } from "@repo/localization";
import { canJoin, getJoinState, useNow, type JoinState } from "@repo/classroom/join-window";
import { usePortal } from "../config";
import { clock, countdown, dayLabel, dayPhrase, MINUTE } from "../format";
import { Avatar, Dialog, EmptyState, ErrorState, InlineError, PageHeader, Pill, Segmented, Skeleton, ease } from "../primitives";

type Session = {
  id: string;
  scheduledStart: string;
  scheduledEnd: string;
  status: string;
  joinOpensAt?: string;
  joinClosesAt?: string;
};

type Booking = {
  id: string;
  teacher: string;
  teacherTimeZone?: string;
  avatar: string | null;
  language: string;
  type: string;
  status: string;
  totalSessions: number;
  completedSessions: number;
  nextSession: Session | null;
  /**
   * When student cancellation closes, from the server (the same rule the cancel
   * route enforces). null means no session is scheduled yet, which the route
   * treats as cancellable.
   */
  cancelClosesAt?: string | null;
  /** Past its join window, waiting for automatic settlement. */
  endedSession?: { scheduledStart: string; scheduledEnd: string } | null;
  review: { rating: number; comment: string | null } | null;
  amountPaid: number;
  scheduledStart?: string;
  createdAt: string;
};

type Tab = "upcoming" | "past" | "cancelled";

/** Bookings shown before "Show more". */
const PAGE = 10;

/**
 * Whether the cancel route will still accept a cancel. The boundary comes from
 * the server (`cancelClosesAt`), not from a number written here, so this button
 * cannot drift from the route. Inclusive: landing exactly on the boundary is
 * allowed.
 */
function canCancelNow(b: Booking, now: number): boolean {
  if (!b.cancelClosesAt) return true;
  const closesAt = Date.parse(b.cancelClosesAt);
  return Number.isFinite(closesAt) && now <= closesAt;
}

const kindOf = (type: string) => (type === "DEMO" ? "Demo class" : type === "COURSE" ? "Course" : "Class");

function stateOf(s: Session, now: number): JoinState {
  return getJoinState(s, now);
}

/** The date a booking is filed under in the agenda. */
function anchorOf(b: Booking) {
  return b.nextSession?.scheduledStart ?? b.endedSession?.scheduledStart ?? b.scheduledStart ?? b.createdAt;
}

export function ClassesScreen() {
  const { href, fetch, features } = usePortal();
  const now = useNow();
  const [tab, setTab] = useStickyState<Tab>("classes:tab", "upcoming");
  const [cancelling, setCancelling] = useState<Booking | null>(null);
  const [rescheduling, setRescheduling] = useState<{ booking: Booking; session: Session } | null>(null);
  const [reviewing, setReviewing] = useState<Booking | null>(null);
  const [limit, setLimit] = useState(PAGE);

  // One cache key per tab: switching back is instant and a tab never shows
  // another tab's bookings while it loads.
  const { data, error, isLoading, isStale, updatedAt, refetch } = useJsonResource<{ bookings: Booking[] }>(
    `/api/students/classes?filter=${tab}`,
    { staleMs: 30_000 }
  );

  const groups = useMemo(() => {
    const bookings = [...(data?.bookings ?? [])].sort((a, b) =>
      tab === "upcoming"
        ? Date.parse(anchorOf(a)) - Date.parse(anchorOf(b))
        : Date.parse(anchorOf(b)) - Date.parse(anchorOf(a))
    );
    const out: { label: string; items: Booking[] }[] = [];
    for (const b of bookings.slice(0, limit)) {
      const d = new Date(anchorOf(b));
      // Upcoming reads like a diary (by day); history reads like a log (by month).
      const label =
        tab === "upcoming"
          ? `${dayLabel(d, now)}${["Today", "Tomorrow"].includes(dayLabel(d, now)) ? ` · ${formatInZone(d, { weekday: "long", day: "numeric", month: "long" })}` : ""}`
          : formatInZone(d, { month: "long", year: "numeric" });
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(b);
      else out.push({ label, items: [b] });
    }
    return out;
  }, [data, tab, now, limit]);

  const count = data?.bookings.length ?? 0;

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        title="My classes"
        description="Join, move or cancel your bookings, and look back at what you've covered."
        actions={
          <Button asChild variant="primary">
            <Link href={href("/discover")}>
              <CalendarPlus className="h-4 w-4" /> Book a class
            </Link>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<Tab>
          label="Classes"
          value={tab}
          onChange={(next) => {
            setTab(next);
            setLimit(PAGE);
          }}
          options={[
            { value: "upcoming", label: "Upcoming" },
            { value: "past", label: "Past" },
            { value: "cancelled", label: "Cancelled" },
          ]}
        />
        {data && count > 0 && (
          <p className="text-[12px] text-text-subtle">
            {count} {tab === "upcoming" ? "booked" : tab === "past" ? "completed" : "cancelled"}
          </p>
        )}
      </div>

      {isStale && <StaleDataNotice onRetry={() => void refetch()} updatedAt={updatedAt} />}

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease }}
        >
          {isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-4 w-40" />
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-[104px] rounded-xl" />
              ))}
            </div>
          ) : error && !data ? (
            <ErrorState title="We couldn't load your classes" onRetry={() => void refetch()} />
          ) : count === 0 ? (
            <div className="rounded-xl border border-dashed border-border-strong">
              {tab === "upcoming" ? (
                <EmptyState
                  icon={CalendarPlus}
                  title="No classes booked"
                  body="Find a teacher and pick a time. A 45-minute demo is the easiest way to start."
                  action={
                    <Button asChild variant="gold">
                      <Link href={href("/discover")}>Find a teacher</Link>
                    </Button>
                  }
                />
              ) : tab === "past" ? (
                <EmptyState icon={History} title="No past classes yet" body="Classes you finish will be kept here." />
              ) : (
                <EmptyState icon={CalendarX2} title="Nothing cancelled" body="Classes you or a teacher cancel will show up here." />
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {groups.map((g) => (
                <section key={g.label} aria-label={g.label}>
                  <h2 className="mb-2.5 flex items-center gap-3 text-[12px] font-bold uppercase tracking-[0.12em] text-text-subtle">
                    {g.label}
                    <span className="h-px flex-1 bg-border" aria-hidden />
                  </h2>
                  <ul className="space-y-2.5">
                    {g.items.map((b) => (
                      <ClassRow
                        key={b.id}
                        booking={b}
                        tab={tab}
                        now={now}
                        onCancel={() => setCancelling(b)}
                        onReschedule={
                          features.reschedule && b.nextSession
                            ? () => setRescheduling({ booking: b, session: b.nextSession! })
                            : undefined
                        }
                        onReview={tab === "past" && reviewable(b) ? () => setReviewing(b) : undefined}
                      />
                    ))}
                  </ul>
                </section>
              ))}
              {count > limit && (
                <div className="text-center">
                  <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
                    Show more ({count - limit} left)
                  </Button>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <CancelDialog booking={cancelling} onClose={() => setCancelling(null)} fetchImpl={fetch} now={now} />
      <RescheduleDialog target={rescheduling} onClose={() => setRescheduling(null)} fetchImpl={fetch} now={now} />
      <ReviewDialog booking={reviewing} onClose={() => setReviewing(null)} fetchImpl={fetch} />
    </div>
  );
}

/* ── Row ────────────────────────────────────────────────────────────────── */

function ClassRow({
  booking: b,
  tab,
  now,
  onCancel,
  onReschedule,
  onReview,
}: {
  booking: Booking;
  tab: Tab;
  now: number;
  onCancel: () => void;
  onReschedule?: () => void;
  onReview?: () => void;
}) {
  const { href } = usePortal();
  const session = b.nextSession;
  const state = session ? stateOf(session, now) : null;
  const joinable = state ? canJoin(state) : false;
  const start = session ? new Date(session.scheduledStart) : null;
  const end = session ? new Date(session.scheduledEnd) : null;
  const minutes = start && end ? Math.round((end.getTime() - start.getTime()) / MINUTE) : null;
  const cancellable = tab === "upcoming" && !!start && canCancelNow(b, now);
  const anchor = new Date(anchorOf(b));

  const rail =
    tab === "cancelled" ? "bg-alert/40" : tab === "past" ? "bg-trust/50" : joinable ? "bg-action" : state === "soon" ? "bg-action/50" : "bg-brand/30";

  return (
    <li
      className={cn(
        "relative flex flex-col overflow-hidden rounded-xl border bg-surface shadow-level-1 transition-colors sm:flex-row",
        joinable ? "border-action/50" : "border-border",
        tab === "cancelled" && "opacity-80"
      )}
    >
      <span className={cn("absolute inset-y-0 left-0 w-1", rail)} aria-hidden />

      {/* Time */}
      <div className="flex shrink-0 items-baseline gap-2 border-b border-border px-5 py-2.5 pl-6 sm:w-[124px] sm:flex-col sm:justify-center sm:gap-0 sm:border-b-0 sm:border-r sm:py-3">
        {tab === "upcoming" && start ? (
          <>
            <span className="text-[18px] font-extrabold tracking-[-0.03em] tabular-nums text-text">{clock(start)}</span>
            <span className="text-[12px] tabular-nums text-text-subtle">
              {end ? `to ${clock(end)}` : ""}
              {minutes ? (
                <span className="sm:block">
                  <span className="sm:hidden"> · </span>
                  {minutes} min
                </span>
              ) : null}
            </span>
            <span className="text-[11px] text-text-subtle">{zoneOffsetLabel(viewerTimeZone(), start)}</span>
          </>
        ) : (
          <>
            <span className="text-[18px] font-extrabold tracking-[-0.03em] tabular-nums text-text">{formatInZone(anchor, { day: "numeric" })}</span>
            {/* Past and cancelled bookings carry no session time, so this is the booking date. */}
            <span className="text-[12px] text-text-subtle">Booked · {formatInZone(anchor, { month: "short" })}</span>
          </>
        )}
      </div>

      {/* Details */}
      <div className="flex min-w-0 flex-1 items-center gap-3.5 px-5 py-3">
        <Avatar name={b.teacher} src={b.avatar} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <p className="truncate text-[15px] font-bold tracking-[-0.01em] text-text">{b.teacher}</p>
            <StatusLine booking={b} tab={tab} state={state} start={start} now={now} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-text-muted">
            <span className="rounded-md bg-surface-inset px-1.5 py-px text-[11px] font-semibold text-text-secondary">{b.language}</span>
            <span>{kindOf(b.type)}</span>
            {b.totalSessions > 1 && (
              <span className="text-text-subtle">
                · {b.completedSessions} of {b.totalSessions} sessions done
              </span>
            )}
            {tab === "upcoming" && session && !joinable && (
              <span className="text-text-subtle">
                · Join opens {clock(new Date(session.joinOpensAt ?? Date.parse(session.scheduledStart) - 10 * MINUTE))}
              </span>
            )}
          </div>
          {tab === "upcoming" && start && <OtherZoneTime at={start} timeZone={b.teacherTimeZone} who="teacher" className="mt-1.5" />}
        </div>
      </div>

      {/* Actions */}
      {tab === "upcoming" && session && (
        <div className="flex shrink-0 flex-col justify-center gap-1 border-t border-border px-4 py-2.5 sm:items-end sm:border-t-0">
          <div className="flex items-center gap-1">
            {joinable && (
              <Button asChild variant="gold" size="sm">
                <Link href={href(`/live/${session.id}`)}>
                  <Video className="h-4 w-4" /> {state === "live" ? "Rejoin class" : "Join class"}
                </Link>
              </Button>
            )}
            {onReschedule && (
              <Button variant="ghost" size="sm" onClick={onReschedule}>
                <CalendarClock className="h-3.5 w-3.5" /> Reschedule
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className={cn(cancellable && "hover:bg-alert/10 hover:text-alert")}
              onClick={onCancel}
              disabled={!cancellable}
              title={cancellable ? undefined : "Cancellation has closed for this class"}
            >
              <CalendarX2 className="h-3.5 w-3.5" /> Cancel
            </Button>
          </div>
          {!cancellable && <p className="px-3 text-[11px] text-text-subtle">Cancellation has closed for this class</p>}
        </div>
      )}
      {tab === "past" && onReview && (
        <div className="flex shrink-0 flex-col justify-center border-t border-border px-4 py-2.5 sm:border-t-0">
          <Button variant="outline" size="sm" onClick={onReview}>
            <Star className="h-4 w-4" /> Rate this class
          </Button>
        </div>
      )}
    </li>
  );
}

function StatusLine({ booking: b, tab, state, start, now }: { booking: Booking; tab: Tab; state: JoinState | null; start: Date | null; now: number }) {
  if (tab === "cancelled") {
    return (
      <Pill tone="alert">
        <XCircle className="h-3 w-3" /> Cancelled
      </Pill>
    );
  }
  if (tab === "past") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Pill tone="trust">
          <CheckCircle2 className="h-3 w-3" /> Completed
        </Pill>
        {b.review && (
          <span className="inline-flex items-center gap-0.5" aria-label={`You rated this class ${b.review.rating} out of 5`}>
            {Array.from({ length: 5 }, (_, i) => (
              <Star key={i} className={cn("h-3.5 w-3.5", i < b.review!.rating ? "fill-action text-action" : "text-border-strong")} />
            ))}
          </span>
        )}
      </span>
    );
  }
  if (!b.nextSession) {
    return b.endedSession ? (
      <Pill tone="neutral">Ended {clock(new Date(b.endedSession.scheduledEnd))} · settling automatically</Pill>
    ) : (
      <Pill tone="neutral">Waiting for a time</Pill>
    );
  }
  if (state === "live") return <Pill tone="trust" dot>In progress</Pill>;
  if (state === "open") return <Pill tone="action" dot>Classroom open</Pill>;
  if (state === "soon" && start) return <Pill tone="action">Starts {countdown(start, now)}</Pill>;
  return <Pill tone="brand">{b.status === "PENDING" ? "Awaiting confirmation" : "Confirmed"}</Pill>;
}

/* ── Dialogs ────────────────────────────────────────────────────────────── */

async function errorFrom(res: Response, fallback: string) {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  return body?.error || body?.message || fallback;
}

/** Mirrors the server rule (@repo/live-classes reviews.ts): a class that took place, not yet reviewed. */
function reviewable(b: Booking): boolean {
  return !b.review && (b.status === "COMPLETED" || b.completedSessions > 0);
}

const REVIEW_COMMENT_MAX = 1000;
const STAR_LABELS = ["Poor", "Fair", "Good", "Very good", "Excellent"];

function ReviewDialog({ booking, onClose, fetchImpl }: { booking: Booking | null; onClose: () => void; fetchImpl: typeof fetch }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setRating(0);
    setComment("");
    setError(null);
    onClose();
  };

  const submit = async () => {
    if (!booking || rating === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchImpl(`/api/students/classes/${booking.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ rating, comment: comment.trim() || undefined }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Could not save your review"));
      invalidateResource("/api/students/classes");
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your review");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!booking}
      onClose={close}
      busy={busy}
      title="How was your class?"
      icon={
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-action/10 text-action">
          <Star className="h-5 w-5" />
        </span>
      }
      description={
        booking ? (
          <>
            {kindOf(booking.type)} with <span className="font-semibold text-text">{booking.teacher}</span>. Your rating helps other students choose.
          </>
        ) : null
      }
    >
      <div role="radiogroup" aria-label="Rating" className="flex items-center gap-1">
        {STAR_LABELS.map((label, i) => (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={rating === i + 1}
            aria-label={`${i + 1} star${i ? "s" : ""}: ${label}`}
            onClick={() => setRating(i + 1)}
            disabled={busy}
            className="flex h-11 w-11 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
          >
            <Star className={cn("h-7 w-7", i < rating ? "fill-action text-action" : "text-border-strong")} />
          </button>
        ))}
        <span className="ml-2 text-[13px] font-semibold text-text-muted" aria-live="polite">
          {rating ? STAR_LABELS[rating - 1] : ""}
        </span>
      </div>
      <label className="mt-4 block text-[13px] font-semibold text-text" htmlFor="review-comment">
        What went well, or could be better? <span className="font-normal text-text-subtle">(optional)</span>
      </label>
      <textarea
        id="review-comment"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={REVIEW_COMMENT_MAX}
        rows={4}
        disabled={busy}
        className="mt-1.5 w-full rounded-lg border border-border bg-surface px-3 py-2 text-[14px] text-text"
      />
      <p className="mt-1 text-right text-[11px] text-text-subtle">
        {comment.length}/{REVIEW_COMMENT_MAX}
      </p>
      {error && <InlineError className="mt-3">{error}</InlineError>}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={close} disabled={busy}>
          Not now
        </Button>
        <Button variant="primary" onClick={() => void submit()} disabled={busy || rating === 0}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Submit review
        </Button>
      </div>
    </Dialog>
  );
}

function CancelDialog({ booking, onClose, fetchImpl, now }: { booking: Booking | null; onClose: () => void; fetchImpl: typeof fetch; now: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = booking?.nextSession ? new Date(booking.nextSession.scheduledStart) : null;

  const close = () => {
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!booking) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchImpl(`/api/students/classes/${booking.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Failed to cancel booking"));
      // Cancelling moves the booking between tabs, so drop all of them.
      invalidateResource("/api/students/classes");
      invalidateResource("/api/students/dashboard");
      invalidateResource("/api/students/wallet");
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel booking");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!booking}
      onClose={close}
      busy={busy}
      title="Cancel this class?"
      icon={
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-alert/10 text-alert">
          <CalendarX2 className="h-5 w-5" />
        </span>
      }
      description={
        booking && start ? (
          <>
            {kindOf(booking.type)} with <span className="font-semibold text-text">{booking.teacher}</span> {dayPhrase(start, now)} at {clock(start)}.
          </>
        ) : null
      }
    >
      <p className="rounded-lg border border-border bg-surface-inset px-4 py-3 text-[13px] leading-relaxed text-text-muted">
        It is still inside the cancellation window, so the coins held for it go back to your wallet in full.
      </p>
      {error && <InlineError className="mt-4">{error}</InlineError>}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={close} disabled={busy}>
          Keep class
        </Button>
        <Button variant="danger" onClick={() => void confirm()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarX2 className="h-4 w-4" />}
          Cancel class
        </Button>
      </div>
    </Dialog>
  );
}

type RescheduleOption = { startAt: string; endAt: string; offsetMinutes: number; available: boolean };

function RescheduleDialog({
  target,
  onClose,
  fetchImpl,
  now,
}: {
  target: { booking: Booking; session: Session } | null;
  onClose: () => void;
  fetchImpl: typeof fetch;
  now: number;
}) {
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<RescheduleOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const original = target ? new Date(target.session.scheduledStart) : null;
  const sessionId = target?.session.id ?? null;

  // Which times the teacher is actually free for comes from the server, the
  // same engine the move itself is checked against, so every time offered
  // here is one the move will accept.
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    /* eslint-disable react-hooks/set-state-in-effect -- reset and load when a
       different class is opened; there is nothing to derive this from. */
    setOptions(null);
    setLoadError(null);
    /* eslint-enable react-hooks/set-state-in-effect */
    fetchImpl(`/api/students/classes/${sessionId}/reschedule-options`, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error(await errorFrom(res, "Couldn’t load the open times"));
        return (await res.json()) as { options: RescheduleOption[] };
      })
      .then((body) => live && setOptions(body.options))
      .catch((err) => live && setLoadError(err instanceof Error ? err.message : "Couldn’t load the open times"));
    return () => {
      live = false;
    };
  }, [sessionId, fetchImpl]);

  const open = (options ?? []).filter((o) => o.available && new Date(o.startAt).getTime() > now);

  const close = () => {
    setChoice(null);
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!target || !original || choice === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchImpl(`/api/students/classes/${target.session.id}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        // A full ISO timestamp, so the server never reads it in its own zone.
        body: JSON.stringify({ newStartTime: choice }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, "Failed to reschedule booking"));
      invalidateResource("/api/students/classes");
      invalidateResource("/api/students/dashboard");
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reschedule booking");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!target}
      onClose={close}
      busy={busy}
      title="Move this class"
      icon={
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
          <CalendarClock className="h-5 w-5" />
        </span>
      }
      description={
        target && original ? (
          <>
            Booked {dayPhrase(original, now)} at <span className="font-semibold text-text">{clock(original)}</span> with {target.booking.teacher}. You can move it
            up to an hour either way, to a time the teacher is free.
          </>
        ) : null
      }
    >
      {original && options === null && !loadError && (
        <div className="grid grid-cols-4 gap-2" aria-busy="true" aria-label="Loading open times">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-lg" />
          ))}
        </div>
      )}
      {loadError && <InlineError>{loadError}</InlineError>}
      {options !== null && open.length === 0 && (
        <p className="rounded-lg border border-border bg-surface-inset px-4 py-3 text-[13px] leading-relaxed text-text-muted">
          The teacher has no other open time within an hour of this class. Cancel it from the list if you need a different day.
        </p>
      )}
      {open.length > 0 && (
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="New start time">
          {open.map((o) => {
            const selected = choice === o.startAt;
            return (
              <button
                key={o.startAt}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={busy}
                onClick={() => setChoice(o.startAt)}
                className={cn(
                  "flex flex-col items-center rounded-lg border py-2 transition-colors focus-ring disabled:cursor-not-allowed disabled:opacity-40",
                  selected ? "border-brand bg-brand text-brand-on dark:text-navy" : "border-border bg-surface hover:border-border-strong"
                )}
              >
                <span className="text-[13px] font-bold tabular-nums">{clock(new Date(o.startAt))}</span>
                <span className={cn("text-[10px]", selected ? "opacity-80" : "text-text-subtle")}>
                  {o.offsetMinutes > 0 ? "+" : "−"}
                  {Math.abs(o.offsetMinutes)} min
                </span>
              </button>
            );
          })}
        </div>
      )}
      {error && <InlineError className="mt-4">{error}</InlineError>}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={close} disabled={busy}>
          Keep time
        </Button>
        <Button variant="primary" onClick={() => void confirm()} disabled={busy || choice === null}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
          Move class
        </Button>
      </div>
    </Dialog>
  );
}
