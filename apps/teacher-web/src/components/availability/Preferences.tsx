"use client";

import React, { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { outcomeOf, durationLabel } from "./availability-model";

export interface Prefs {
  classMinutes: number;
  slotIntervalMinutes: number;
  bufferMinutes: number;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  maxBookingsPerDay: number | null;
}

const CLASS_LENGTHS = [30, 45, 60, 75, 90, 120];
const INTERVALS = [15, 30, 45, 60, 90, 120];
const BUFFERS = [0, 5, 10, 15, 20, 30, 45, 60];
const NOTICE = [0, 30, 60, 120, 240, 720, 1440, 2880];
const ADVANCE = [7, 14, 30, 60, 90, 180, 365];

const noticeLabel = (m: number) => (m === 0 ? "No minimum" : m < 60 ? `${m} min` : m < 1440 ? `${m / 60} h` : `${m / 1440} day${m === 1440 ? "" : "s"}`);

function withCurrent(options: number[], current: number): number[] {
  return options.includes(current) ? options : [...options, current].sort((a, b) => a - b);
}

function Field({
  label,
  help,
  children,
  id,
}: {
  label: string;
  help: string;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <div className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center sm:gap-6">
      <div>
        <label htmlFor={id} className="text-[14px] font-semibold text-text">
          {label}
        </label>
        <p className="mt-0.5 text-[12px] leading-relaxed text-text-muted">{help}</p>
      </div>
      {children}
    </div>
  );
}

const control =
  "h-10 w-full rounded-lg border border-border-strong bg-surface px-2.5 text-[14px] text-text outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/30";

export function Preferences({ initial, onSaved }: { initial: Prefs; onSaved: (message: string) => void }) {
  const id = useId();
  const [saved, setSaved] = useState(initial);
  const [p, setP] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = JSON.stringify(p) !== JSON.stringify(saved);
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setP((cur) => ({ ...cur, [key]: value }));
  const num = (key: keyof Prefs) => (e: React.ChangeEvent<HTMLSelectElement>) => set(key, Number(e.target.value) as never);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetchWithRefresh("/api/teachers/availability/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      });
      const out = await outcomeOf<{ preferences?: Prefs } & Partial<Prefs>>(res, "We couldn't save your preferences. Please try again.");
      if (out.kind !== "ok") {
        setError(out.message);
        return;
      }
      setSaved(p);
      onSaved("Booking preferences saved");
    } catch {
      setError("We couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="prefs-heading" className="lm-panel p-5 sm:p-6">
      <h2 id="prefs-heading" className="text-[16px] font-bold text-text">
        Booking preferences
      </h2>
      <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-text-muted">
        How your hours are cut into bookable times. Changing these never moves or cancels a class that&apos;s already booked.
      </p>

      <div className="mt-2 divide-y divide-border">
        <Field id={`${id}-len`} label="Class length" help="The length of a standard class. Demo classes keep their own fixed length.">
          <select id={`${id}-len`} className={control} value={p.classMinutes} onChange={num("classMinutes")}>
            {withCurrent(CLASS_LENGTHS, p.classMinutes).map((m) => (
              <option key={m} value={m}>
                {durationLabel(m)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${id}-step`} label="Start times every" help="How often a class can start inside your hours, e.g. every 30 minutes gives 9:00, 9:30, 10:00…">
          <select id={`${id}-step`} className={control} value={p.slotIntervalMinutes} onChange={num("slotIntervalMinutes")}>
            {withCurrent(INTERVALS, p.slotIntervalMinutes).map((m) => (
              <option key={m} value={m}>
                {durationLabel(m)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${id}-buf`} label="Break between classes" help="Time kept free after each class, so you can rest or prepare.">
          <select id={`${id}-buf`} className={control} value={p.bufferMinutes} onChange={num("bufferMinutes")}>
            {withCurrent(BUFFERS, p.bufferMinutes).map((m) => (
              <option key={m} value={m}>
                {m === 0 ? "No break" : durationLabel(m)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${id}-notice`} label="Minimum notice" help="The soonest a student can book, counted from right now.">
          <select id={`${id}-notice`} className={control} value={p.minNoticeMinutes} onChange={num("minNoticeMinutes")}>
            {withCurrent(NOTICE, p.minNoticeMinutes).map((m) => (
              <option key={m} value={m}>
                {noticeLabel(m)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${id}-adv`} label="Booking window" help="How far ahead students can book.">
          <select id={`${id}-adv`} className={control} value={p.maxAdvanceDays} onChange={num("maxAdvanceDays")}>
            {withCurrent(ADVANCE, p.maxAdvanceDays).map((d) => (
              <option key={d} value={d}>
                {d} days ahead
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${id}-cap`} label="Most classes a day" help="Stops a day from filling up. Leave on “No limit” if you don't need one.">
          <select
            id={`${id}-cap`}
            className={control}
            value={p.maxBookingsPerDay ?? ""}
            onChange={(e) => set("maxBookingsPerDay", e.target.value === "" ? null : Number(e.target.value))}
          >
            <option value="">No limit</option>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "class" : "classes"}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] font-medium text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex items-center justify-end gap-3">
        {dirty && <span className="text-[12px] text-text-muted">You have unsaved changes</span>}
        <Button type="button" onClick={() => void save()} disabled={busy || !dirty}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Save preferences
        </Button>
      </div>
    </section>
  );
}
