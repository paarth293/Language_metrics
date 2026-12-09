"use client";

import React, { useMemo, useState } from "react";
import { AlertCircle, CalendarOff, ChevronLeft, ChevronRight, Clock, Loader2, Plus, Trash2, X } from "lucide-react";
import { useJsonResource } from "@repo/ui/useResource";
import { invalidateResource } from "@repo/ui/resource-cache";
import {
  addDays,
  addMonths,
  dateKeyInZone,
  formatTimeRange,
  longDate,
  monthGrid,
  monthTitle,
  weekdayInitials,
  zoneLabel,
} from "@repo/ui/booking/slot-format";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/Button";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { ConflictDialog } from "./ConflictDialog";
import {
  clock12,
  dayState,
  dayTone,
  outcomeOf,
  type CalendarHold,
  type CalendarSession,
  type ConflictView,
  type DateException,
  type DayTone,
  type SaveOutcome,
  type WeeklyInterval,
} from "./availability-model";

type ExceptionWithId = DateException & { id: string };
type Kind = "BLOCK_DAY" | "BLOCK" | "EXTRA" | "ONLY";

const KINDS: { value: Kind; label: string; help: string }[] = [
  { value: "BLOCK_DAY", label: "Block the whole day", help: "No bookings at all. Good for holidays and leave." },
  { value: "BLOCK", label: "Block some hours", help: "Keep the day open but take a window out of it." },
  { value: "EXTRA", label: "Add extra hours", help: "Open more time on top of your usual hours." },
  { value: "ONLY", label: "Different hours today", help: "Use only these hours instead of your usual ones." },
];

const REASONS = [
  { value: "HOLIDAY", label: "Holiday" },
  { value: "LEAVE", label: "Leave" },
  { value: "OTHER", label: "Other" },
] as const;

const TONE_CELL: Record<DayTone, string> = {
  blocked: "bg-danger/[0.07] border-danger/30",
  booked: "bg-brand/[0.07] border-brand/30",
  open: "bg-trust/[0.07] border-trust/30",
  off: "bg-surface border-border",
};

const inputCls =
  "h-10 rounded-lg border border-border-strong bg-surface px-2.5 text-[14px] tabular-nums text-text outline-none focus:border-brand focus:ring-2 focus:ring-brand/30";

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function describeException(e: DateException): string {
  const hours = e.startMinute !== null && e.endMinute !== null ? `${clock12(e.startMinute)} – ${clock12(e.endMinute)}` : "";
  if (e.kind === "BLOCK") return hours ? `Blocked ${hours}` : "Whole day blocked";
  if (e.kind === "EXTRA") return `Extra hours ${hours}`;
  return `Only ${hours}`;
}

export function CalendarPanel({
  weekly,
  exceptions,
  timeZone,
  onChanged,
}: {
  weekly: WeeklyInterval[];
  exceptions: ExceptionWithId[];
  timeZone: string;
  /** A date change was saved or removed: reload the availability and say so. */
  onChanged: (message: string) => void;
}) {
  const today = dateKeyInZone(new Date(), timeZone);
  const [cursor, setCursor] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }));
  const [selected, setSelected] = useState(today);

  const weeks = useMemo(() => monthGrid(cursor.year, cursor.month), [cursor]);
  const first = weeks[0]![0]!.key;
  const last = weeks[weeks.length - 1]![6]!.key;
  // Padded by a day each side so a class near midnight lands on the right cell
  // whichever zone the browser is in.
  const url = `/api/teachers/schedule?from=${encodeURIComponent(`${addDays(first, -1)}T00:00:00.000Z`)}&to=${encodeURIComponent(`${addDays(last, 2)}T00:00:00.000Z`)}`;
  const month = useJsonResource<{ sessions: CalendarSession[]; holds?: CalendarHold[] }>(url, { staleMs: 20_000, pollMs: 60_000 });
  const sessions = useMemo(() => month.data?.sessions ?? [], [month.data]);
  const holds = useMemo(() => month.data?.holds ?? [], [month.data]);

  const states = useMemo(() => {
    const map = new Map<string, ReturnType<typeof dayState>>();
    for (const w of weeks) for (const c of w) map.set(c.key, dayState(c.key, weekly, exceptions, sessions, holds, timeZone));
    return map;
  }, [weeks, weekly, exceptions, sessions, holds, timeZone]);
  const selectedState = states.get(selected) ?? dayState(selected, weekly, exceptions, sessions, holds, timeZone);

  const [pending, setPending] = useState<{ conflicts: ConflictView[]; retry: () => Promise<SaveOutcome> } | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);
  const [pendingError, setPendingError] = useState<string | null>(null);

  // Bumped after every successful write so the date form resets and closes.
  const [formEpoch, setFormEpoch] = useState(0);
  const refresh = (message: string) => {
    setFormEpoch((n) => n + 1);
    invalidateResource("/api/teachers/schedule");
    invalidateResource("/api/teachers/availability");
    void month.refetch();
    onChanged(message);
  };

  /** Runs a write; a conflict opens the dialog instead of failing, and confirming re-runs it acknowledged. */
  const run = async (attempt: (ack: boolean) => Promise<SaveOutcome>, done: string): Promise<{ ok: boolean; error?: string }> => {
    const out = await attempt(false).catch((): SaveOutcome => ({ kind: "error", message: "We couldn't reach the server. Try again." }));
    if (out.kind === "ok") {
      refresh(done);
      return { ok: true };
    }
    if (out.kind === "conflict") {
      setPendingError(null);
      setPending({
        conflicts: out.conflicts,
        retry: () => attempt(true),
      });
      // The dialog owns the rest of the flow; the form stays as it was.
      return { ok: false };
    }
    return { ok: false, error: out.message };
  };

  const confirmPending = async () => {
    if (!pending) return;
    setPendingBusy(true);
    setPendingError(null);
    const out = await pending.retry().catch((): SaveOutcome => ({ kind: "error", message: "We couldn't reach the server. Try again." }));
    setPendingBusy(false);
    if (out.kind === "ok") {
      setPending(null);
      refresh("Saved. Your booked classes were kept.");
    } else {
      setPendingError(out.message);
    }
  };

  const [removing, setRemoving] = useState<string | null>(null);
  const remove = async (id: string) => {
    setRemoving(id);
    await run(async (ack) => outcomeOf(await fetchWithRefresh(`/api/teachers/availability/exceptions/${id}${ack ? "?acknowledgeConflicts=1" : ""}`, { method: "DELETE" }), "We couldn't remove that change."), "Date change removed");
    setRemoving(null);
  };

  const titleCase = monthTitle(cursor.year, cursor.month);
  const dow = weekdayInitials();
  const isPast = selected < today;

  return (
    <section aria-labelledby="calendar-heading" className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="lm-panel overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <h2 id="calendar-heading" className="font-display text-[18px] font-bold tracking-[-0.01em] text-text">
            {titleCase}
          </h2>
          {month.isRevalidating && <Loader2 className="h-4 w-4 animate-spin text-text-muted" aria-label="Refreshing" />}
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setCursor((c) => addMonths(c.year, c.month, -1))}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-border-strong text-text-muted hover:border-brand/50 hover:text-brand focus-ring"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCursor({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
                setSelected(today);
              }}
              className="min-h-9 rounded-full border border-border-strong px-3.5 text-[13px] font-semibold text-text-secondary hover:border-brand/50 hover:text-brand focus-ring"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setCursor((c) => addMonths(c.year, c.month, 1))}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-border-strong text-text-muted hover:border-brand/50 hover:text-brand focus-ring"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-2 sm:p-4">
          <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-semibold uppercase tracking-wide text-text-subtle">
            {dow.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          {month.error !== undefined && month.data === undefined ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <AlertCircle className="h-7 w-7 text-alert" />
              <p className="text-[14px] font-semibold text-text">We couldn&apos;t load your classes for this month</p>
              <Button variant="outline" size="sm" onClick={() => void month.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <div role="grid" aria-label={titleCase} className="grid gap-1" aria-busy={month.isLoading}>
              {weeks.map((w, i) => (
                <div role="row" key={i} className="grid grid-cols-7 gap-1">
                  {w.map((cell) => {
                    const s = states.get(cell.key)!;
                    const tone = dayTone(s);
                    const isSel = cell.key === selected;
                    const label = [
                      longDate(cell.key),
                      s.blocked ? "blocked" : s.windows.length ? "open" : "not available",
                      s.booked.length ? `${s.booked.length} booked` : "",
                      s.holds.length ? `${s.holds.length} pending` : "",
                    ]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <button
                        role="gridcell"
                        key={cell.key}
                        type="button"
                        aria-label={label}
                        aria-selected={isSel}
                        onClick={() => setSelected(cell.key)}
                        className={cn(
                          "flex min-h-[4.25rem] flex-col items-stretch rounded-lg border p-1.5 text-left transition-colors focus-ring sm:min-h-[5.5rem] sm:p-2",
                          TONE_CELL[tone],
                          !cell.inMonth && "opacity-45",
                          cell.key < today && "opacity-60",
                          isSel && "ring-2 ring-brand ring-offset-1 ring-offset-bg"
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-bold tabular-nums",
                            cell.key === today ? "bg-brand text-brand-on" : "text-text"
                          )}
                        >
                          {cell.day}
                        </span>
                        <span className="mt-auto flex flex-col gap-0.5 text-[10px] font-semibold leading-tight sm:text-[11px]">
                          {s.blocked && <span className="truncate text-danger">Blocked</span>}
                          {s.booked.length > 0 && <span className="truncate text-brand">{s.booked.length} booked</span>}
                          {s.holds.length > 0 && <span className="truncate text-gold">{s.holds.length} pending</span>}
                          {!s.blocked && s.booked.length === 0 && s.holds.length === 0 && s.windows.length > 0 && (
                            <span className="truncate text-trust">Open</span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-3 text-[12px] text-text-muted" aria-label="Legend">
          {[
            ["bg-trust", "Open for booking"],
            ["bg-brand", "Booked"],
            ["bg-gold", "Pending (held while a student pays)"],
            ["bg-danger", "Blocked"],
          ].map(([c, l]) => (
            <li key={l} className="flex items-center gap-1.5">
              <span className={cn("h-2.5 w-2.5 rounded-full", c)} aria-hidden /> {l}
            </li>
          ))}
          <li className="ml-auto flex items-center gap-1.5">
            <Clock className="h-3 w-3" aria-hidden /> {zoneLabel(timeZone)}
          </li>
        </ul>
      </div>

      <aside className="lm-panel h-fit space-y-5 p-5" aria-label={`Details for ${longDate(selected)}`}>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-text-subtle">{selected === today ? "Today" : isPast ? "Past day" : "Selected day"}</p>
          <h3 className="mt-0.5 text-[18px] font-bold text-text">{longDate(selected)}</h3>
        </div>

        <div>
          <h4 className="text-[12px] font-bold uppercase tracking-wide text-text-subtle">Bookable hours</h4>
          {selectedState.blocked ? (
            <p className="mt-1.5 flex items-center gap-2 text-[13px] font-medium text-danger">
              <CalendarOff className="h-4 w-4" aria-hidden /> Blocked. Students can&apos;t book this day.
            </p>
          ) : selectedState.windows.length === 0 ? (
            <p className="mt-1.5 text-[13px] text-text-muted">Not available. This isn&apos;t one of your working days.</p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {selectedState.windows.map((w) => (
                <li key={w.start} className="text-[14px] font-semibold tabular-nums text-text">
                  {clock12(w.start)} – {clock12(w.end)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <h4 className="text-[12px] font-bold uppercase tracking-wide text-text-subtle">Classes</h4>
          {selectedState.booked.length === 0 && selectedState.holds.length === 0 ? (
            <p className="mt-1.5 text-[13px] text-text-muted">Nothing booked yet.</p>
          ) : (
            <ul className="mt-1.5 space-y-2">
              {selectedState.booked.map((b) => (
                <li key={b.id} className="rounded-lg border border-brand/25 bg-brand/[0.06] px-3 py-2">
                  <p className="text-[13px] font-semibold text-text">{b.student.name}</p>
                  <p className="text-[12px] tabular-nums text-text-muted">
                    {formatTimeRange(b.scheduledStart, b.scheduledEnd, timeZone)} · {b.booking.type.toLowerCase()}
                  </p>
                </li>
              ))}
              {selectedState.holds.map((h) => (
                <li key={h.id} className="rounded-lg border border-gold/40 bg-gold/10 px-3 py-2">
                  <p className="text-[13px] font-semibold text-text">Pending booking</p>
                  <p className="text-[12px] tabular-nums text-text-muted">
                    {formatTimeRange(h.startAt, h.endAt, timeZone)} · held while a student pays
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {exceptions.some((e) => e.date === selected) && (
          <div>
            <h4 className="text-[12px] font-bold uppercase tracking-wide text-text-subtle">Changes for this date</h4>
            <ul className="mt-1.5 space-y-2">
              {exceptions
                .filter((e) => e.date === selected)
                .map((e) => (
                  <li key={e.id} className="flex items-start justify-between gap-2 rounded-lg border border-border px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-text">{describeException(e)}</p>
                      {(e.reason || e.note) && (
                        <p className="truncate text-[12px] text-text-muted">{[e.reason && e.reason[0] + e.reason.slice(1).toLowerCase(), e.note].filter(Boolean).join(" · ")}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void remove(e.id)}
                      disabled={removing === e.id}
                      aria-label={`Remove: ${describeException(e)}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-danger/10 hover:text-danger focus-ring disabled:opacity-50"
                    >
                      {removing === e.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        )}

        {isPast ? (
          <p className="text-[12px] text-text-muted">Past days can&apos;t be changed.</p>
        ) : (
          <ExceptionForm
            key={`${selected}-${formEpoch}`}
            date={selected}
            onSubmit={(body) =>
              run(
                async (ack) =>
                  outcomeOf(
                    await fetchWithRefresh("/api/teachers/availability/exceptions", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ ...body, acknowledgeConflicts: ack }),
                    }),
                    "We couldn't save that change. Please try again."
                  ),
                "Date change saved"
              )
            }
          />
        )}
      </aside>

      <ConflictDialog
        conflicts={pending?.conflicts ?? null}
        busy={pendingBusy}
        error={pendingError}
        onConfirm={() => void confirmPending()}
        onCancel={() => {
          setPending(null);
          setPendingError(null);
        }}
      />
    </section>
  );
}

function ExceptionForm({
  date,
  onSubmit,
}: {
  date: string;
  /** ok: saved. No error and not ok: a conflict dialog took over. */
  onSubmit: (body: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("BLOCK_DAY");
  const [start, setStart] = useState("14:00");
  const [end, setEnd] = useState("16:00");
  const [reason, setReason] = useState<(typeof REASONS)[number]["value"]>("HOLIDAY");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsTimes = kind !== "BLOCK_DAY";
  const timesBad = needsTimes && (!start || !end || minutesOf(end) <= minutesOf(start));

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" /> Change this date
      </Button>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (timesBad) return;
    setBusy(true);
    setError(null);
    const result = await onSubmit({
      date,
      kind: kind === "BLOCK_DAY" ? "BLOCK" : kind,
      ...(needsTimes ? { startTime: start, endTime: end } : {}),
      reason: kind === "EXTRA" || kind === "ONLY" ? "OTHER" : reason,
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (result.error) setError(result.error);
    else if (result.ok) setOpen(false);
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-border bg-surface-inset p-4" aria-label="Change this date">
      <div className="flex items-center justify-between">
        <h4 className="text-[14px] font-bold text-text">Change this date</h4>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-surface focus-ring">
          <X className="h-4 w-4" />
        </button>
      </div>

      <fieldset className="space-y-2">
        <legend className="sr-only">What to change</legend>
        {KINDS.map((k) => (
          <label
            key={k.value}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-brand/40",
              kind === k.value ? "border-brand bg-brand/[0.07]" : "border-border bg-surface hover:border-border-strong"
            )}
          >
            <input type="radio" name="exception-kind" checked={kind === k.value} onChange={() => setKind(k.value)} className="mt-1 h-4 w-4 accent-brand" />
            <span>
              <span className="block text-[13px] font-semibold text-text">{k.label}</span>
              <span className="block text-[12px] leading-snug text-text-muted">{k.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {needsTimes && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="time" step={900} aria-label="From" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} />
          <span className="text-text-muted" aria-hidden>
            to
          </span>
          <input type="time" step={900} aria-label="Until" value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
          {timesBad && (
            <p role="alert" className="basis-full text-[12px] font-medium text-danger">
              The end time must be after the start time.
            </p>
          )}
        </div>
      )}

      {(kind === "BLOCK_DAY" || kind === "BLOCK") && (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Reason">
          {REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={reason === r.value}
              onClick={() => setReason(r.value)}
              className={cn(
                "min-h-9 rounded-full border px-3.5 text-[13px] font-semibold focus-ring",
                reason === r.value ? "border-brand bg-brand text-brand-on" : "border-border-strong bg-surface text-text-secondary hover:border-brand/50"
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}

      <input
        type="text"
        aria-label="Note (only you see this)"
        placeholder="Note (only you see this)"
        maxLength={200}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className={cn(inputCls, "w-full")}
      />

      {error && (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[12px] font-medium text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" className="w-full" disabled={busy || timesBad}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Save change
      </Button>
    </form>
  );
}
