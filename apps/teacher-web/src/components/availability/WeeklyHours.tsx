"use client";

import React, { useMemo, useState } from "react";
import { AlertCircle, Copy, Globe2, Loader2, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/Button";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { ConflictDialog } from "./ConflictDialog";
import {
  DAY_NAMES,
  WEEK_ORDER,
  clock12,
  draftFromWeekly,
  newInterval,
  outcomeOf,
  toMinutes,
  weekProblems,
  weekSignature,
  weeklyFromDraft,
  weeklyMinutes,
  durationLabel,
  MAX_INTERVALS_PER_DAY,
  type ConflictView,
  type WeekDraft,
  type WeeklyInterval,
} from "./availability-model";

const PRESETS: { label: string; hint: string; build: () => WeeklyInterval[] }[] = [
  { label: "Weekdays", hint: "Mon–Fri · 9 AM–5 PM", build: () => [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, startTime: "09:00", endTime: "17:00" })) },
  { label: "Evenings", hint: "Mon–Fri · 5–9 PM", build: () => [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, startTime: "17:00", endTime: "21:00" })) },
  { label: "Weekends", hint: "Sat–Sun · 10 AM–4 PM", build: () => [6, 0].map((d) => ({ dayOfWeek: d, startTime: "10:00", endTime: "16:00" })) },
];

function zoneChoices(current: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    /* older engines: fall through to the current zone only */
  }
  return all.includes(current) ? all : [current, ...all];
}

const timeInput =
  "h-10 w-[7.5rem] rounded-lg border border-border-strong bg-surface px-2.5 text-[14px] tabular-nums text-text outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/30 aria-[invalid=true]:border-danger";

export function WeeklyHours({
  weekly,
  timeZone,
  timeZoneSaved,
  onSaved,
}: {
  weekly: WeeklyInterval[];
  timeZone: string;
  timeZoneSaved: boolean;
  /** Called with a short success message after the server accepted the change. */
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState<WeekDraft>(() => draftFromWeekly(weekly));
  const [zone, setZone] = useState(timeZone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<ConflictView[] | null>(null);

  // What was last loaded or saved, to tell whether the draft has changed.
  const [baseline, setBaseline] = useState(() => `${weekSignature(weekly)}@${timeZone}`);
  const next = useMemo(() => weeklyFromDraft(draft), [draft]);
  const problems = useMemo(() => weekProblems(draft), [draft]);
  const dirty = `${weekSignature(next)}@${zone}` !== baseline;
  const hasProblems = Object.keys(problems).length > 0;
  const total = weeklyMinutes(next);

  const setDay = (day: number, fn: (list: WeekDraft[number]) => WeekDraft[number]) =>
    setDraft((d) => ({ ...d, [day]: fn(d[day] ?? []) }));

  const toggleDay = (day: number, on: boolean) =>
    setDay(day, (list) => (on ? (list.length ? list : [newInterval()]) : []));

  const addInterval = (day: number) =>
    setDay(day, (list) => {
      const last = list[list.length - 1];
      const start = last ? Math.min(toMinutes(last.endTime) + 60, 22 * 60) : 9 * 60;
      const end = Math.min(start + 180, 24 * 60 - 1);
      const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      return [...list, newInterval(hh(start), hh(end))];
    });

  const copyToOthers = (from: number) =>
    setDraft((d) => {
      const out: WeekDraft = { ...d };
      for (const day of [1, 2, 3, 4, 5]) {
        if (day !== from) out[day] = (d[from] ?? []).map((i) => newInterval(i.startTime, i.endTime));
      }
      return out;
    });

  const applyPreset = (build: () => WeeklyInterval[]) => {
    const merged = draftFromWeekly(build());
    setDraft(merged);
  };

  const save = async (acknowledge: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetchWithRefresh("/api/teachers/availability", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ availability: next, timeZone: zone, acknowledgeConflicts: acknowledge }),
      });
      const out = await outcomeOf(res, "We couldn't save your hours. Please try again.");
      if (out.kind === "conflict") {
        setConflicts(out.conflicts);
        return;
      }
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      setConflicts(null);
      setBaseline(`${weekSignature(next)}@${zone}`);
      onSaved("Weekly hours saved");
    } catch {
      setError("We couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="weekly-heading" className="space-y-5">
      <div className="lm-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="weekly-heading" className="text-[16px] font-bold text-text">
              Weekly hours
            </h2>
            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-text-muted">
              Set the hours students can book you every week. Add as many time ranges to a day as you like (a morning and an
              evening, say). Students only ever see times inside these hours.
            </p>
          </div>
          <p className="rounded-full bg-brand-subtle px-3 py-1 text-[12px] font-semibold text-brand">
            {total ? `${durationLabel(total)} a week` : "No hours set"}
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold text-text-muted">Quick start</span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p.build)}
              title={p.hint}
              className="min-h-9 rounded-full border border-border-strong px-3.5 text-[13px] font-semibold text-text-secondary transition-colors hover:border-brand/50 hover:text-brand focus-ring"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-inset px-3.5 py-3">
          <Globe2 className="h-4 w-4 shrink-0 text-text-muted" aria-hidden />
          <label htmlFor="teacher-zone" className="text-[13px] font-semibold text-text">
            Your time zone
          </label>
          <select
            id="teacher-zone"
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            className="h-10 min-w-0 max-w-full flex-1 rounded-lg border border-border-strong bg-surface px-2.5 text-[14px] text-text outline-none focus:border-brand focus:ring-2 focus:ring-brand/30 sm:flex-none sm:basis-72"
          >
            {zoneChoices(zone).map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </select>
          {!timeZoneSaved && (
            <p className="basis-full text-[12px] text-text-muted">
              We guessed this zone. Check it, then save, so students in other countries see your hours at the right time.
            </p>
          )}
        </div>

        <ul className="mt-5 divide-y divide-border rounded-lg border border-border">
          {WEEK_ORDER.map((day) => {
            const list = draft[day] ?? [];
            const on = list.length > 0;
            const problem = problems[day];
            return (
              <li key={day} className="grid gap-3 px-4 py-3.5 sm:grid-cols-[11rem_1fr] sm:gap-5">
                <div className="flex items-center justify-between gap-3 sm:block">
                  <label className="flex cursor-pointer items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={`${DAY_NAMES[day]} available`}
                      onClick={() => toggleDay(day, !on)}
                      className={cn(
                        "relative h-6 w-11 shrink-0 rounded-full transition-colors focus-ring",
                        on ? "bg-brand" : "bg-border-strong"
                      )}
                    >
                      <span
                        className={cn(
                          "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
                          on && "translate-x-5"
                        )}
                      />
                    </button>
                    <span className={cn("text-[14px] font-semibold", on ? "text-text" : "text-text-muted")}>{DAY_NAMES[day]}</span>
                  </label>
                  {on && day >= 1 && day <= 5 && (
                    <button
                      type="button"
                      onClick={() => copyToOthers(day)}
                      className="mt-0 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-text-muted hover:text-brand focus-ring sm:mt-1.5 sm:-ml-2"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden /> Copy to weekdays
                    </button>
                  )}
                </div>

                <div className="min-w-0">
                  {!on ? (
                    <p className="py-2 text-[13px] text-text-subtle">Not available</p>
                  ) : (
                    <div className="space-y-2">
                      {list.map((i) => {
                        const bad = Boolean(problem) && toMinutes(i.endTime) <= toMinutes(i.startTime);
                        return (
                          <div key={i.uid} className="flex flex-wrap items-center gap-2">
                            <input
                              type="time"
                              step={900}
                              aria-label={`${DAY_NAMES[day]} start`}
                              aria-invalid={bad}
                              value={i.startTime}
                              onChange={(e) => setDay(day, (l) => l.map((x) => (x.uid === i.uid ? { ...x, startTime: e.target.value } : x)))}
                              className={timeInput}
                            />
                            <span className="text-text-muted" aria-hidden>
                              to
                            </span>
                            <input
                              type="time"
                              step={900}
                              aria-label={`${DAY_NAMES[day]} end`}
                              aria-invalid={bad}
                              value={i.endTime}
                              onChange={(e) => setDay(day, (l) => l.map((x) => (x.uid === i.uid ? { ...x, endTime: e.target.value } : x)))}
                              className={timeInput}
                            />
                            <span className="hidden text-[12px] tabular-nums text-text-subtle sm:inline">
                              {!bad && toMinutes(i.endTime) > toMinutes(i.startTime)
                                ? `${clock12(toMinutes(i.startTime))} – ${clock12(toMinutes(i.endTime))}`
                                : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => setDay(day, (l) => l.filter((x) => x.uid !== i.uid))}
                              aria-label={`Remove this ${DAY_NAMES[day]} time range`}
                              className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-danger/10 hover:text-danger focus-ring"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        );
                      })}
                      {problem && (
                        <p role="alert" className="flex items-center gap-1.5 text-[12px] font-medium text-danger">
                          <AlertCircle className="h-3.5 w-3.5" aria-hidden /> {problem}
                        </p>
                      )}
                      {list.length < MAX_INTERVALS_PER_DAY && (
                        <button
                          type="button"
                          onClick={() => addInterval(day)}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-[12px] font-semibold text-brand hover:underline focus-ring"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden /> Add another time range
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-[13px] font-medium text-danger">
            {error}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          {dirty && !hasProblems && <span className="text-[12px] text-text-muted">You have unsaved changes</span>}
          <Button type="button" onClick={() => void save(false)} disabled={busy || hasProblems || (!dirty && timeZoneSaved)}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save weekly hours
          </Button>
        </div>
      </div>

      <ConflictDialog
        conflicts={conflicts}
        busy={busy}
        error={error}
        onConfirm={() => void save(true)}
        onCancel={() => {
          setConflicts(null);
          setError(null);
        }}
      />
    </section>
  );
}
