"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { motion } from "framer-motion";
import { CalendarCheck2, Clock, Globe2, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import { CANCEL_WINDOW_HOURS } from "../facts";
import { Eyebrow, PreviewTag, Reveal, SectionHeading } from "./primitives";

const TEACHER_ZONE = "Asia/Kolkata";

/**
 * A fixed Thursday, so the server and the browser format the same instants
 * (no hydration mismatch) and the demo never depends on today's date.
 * Slots are the teacher's 08:00, 13:30, 18:00 and 20:30 in India (UTC+5:30).
 */
const SLOTS_UTC = ["2027-01-07T02:30:00Z", "2027-01-07T08:00:00Z", "2027-01-07T12:30:00Z", "2027-01-07T15:00:00Z"].map((s) => new Date(s));

const ZONES = [
  { id: "Asia/Kolkata", label: "India" },
  { id: "Asia/Dubai", label: "Dubai" },
  { id: "Europe/London", label: "London" },
  { id: "Europe/Berlin", label: "Berlin" },
  { id: "America/New_York", label: "New York" },
  { id: "Asia/Singapore", label: "Singapore" },
  { id: "Australia/Sydney", label: "Sydney" },
];

function format(date: Date, timeZone: string) {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short" }).format(date);
  return { time, day };
}

const noSubscribe = () => () => {};
/** Older IANA names some browsers still report, mapped to the names in ZONES. */
const ZONE_ALIASES: Record<string, string> = { "Asia/Calcutta": "Asia/Kolkata" };
const browserZone = () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone ? (ZONE_ALIASES[zone] ?? zone) : null;
};

export default function TimezoneBooking() {
  // The visitor's own zone once in the browser; the server renders the teacher's.
  const detected = useSyncExternalStore(noSubscribe, browserZone, () => null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState(2);
  const zone = chosen ?? detected ?? TEACHER_ZONE;

  const zones = useMemo(() => {
    if (!detected || ZONES.some((z) => z.id === detected)) return ZONES;
    return [{ id: detected, label: `Your zone (${detected.split("/").pop()?.replace(/_/g, " ")})` }, ...ZONES];
  }, [detected]);

  const slot = SLOTS_UTC[picked];
  const local = format(slot, zone);
  const cancelBy = format(new Date(slot.getTime() - CANCEL_WINDOW_HOURS * 3_600_000), zone);

  return (
    <section className="bg-bg py-24 md:py-32">
      <div className="mx-auto grid max-w-7xl items-center gap-14 px-4 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:gap-20 lg:px-8">
        <div>
          <SectionHeading
            align="left"
            eyebrow={<Eyebrow icon={<Globe2 className="h-3.5 w-3.5" />}>Scheduling without the maths</Eyebrow>}
            title="Your teacher's evening, shown in your morning."
            lead={`Teachers set their hours once. You see every free slot already converted to your time zone, and a clear cancel-by time: free up to ${CANCEL_WINDOW_HOURS} hours before class.`}
          />
          <Reveal className="-mt-4 space-y-3 text-sm text-text-muted">
            <p className="flex items-center gap-2"><CalendarCheck2 className="h-4 w-4 text-trust" /> Only open slots are bookable, so nobody is double-booked.</p>
            <p className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-trust" /> If your teacher cancels, you are refunded in full.</p>
          </Reveal>
        </div>

        <Reveal delay={0.1}>
          <div className="rounded-[2rem] border border-border bg-surface p-6 shadow-lg sm:p-8">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-display text-xl font-semibold text-text">Book a class</p>
                <p className="text-sm text-text-muted">Teacher&apos;s hours are set in India</p>
              </div>
              <PreviewTag />
            </div>

            <label htmlFor="tz-demo" className="mb-2 block text-xs font-bold uppercase tracking-[0.14em] text-text-muted">
              Show times for
            </label>
            <select
              id="tz-demo"
              value={zone}
              onChange={(e) => setChosen(e.target.value)}
              className="mb-6 h-11 w-full rounded-xl border border-border-control bg-surface px-3 text-sm font-semibold text-text focus-ring"
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>{z.label}</option>
              ))}
            </select>

            <div role="radiogroup" aria-label="Available slots" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {SLOTS_UTC.map((s, i) => {
                const { time, day } = format(s, zone);
                const selected = i === picked;
                return (
                  <button
                    key={s.toISOString()}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setPicked(i)}
                    className={cn(
                      "relative rounded-2xl border px-3 py-3 text-center transition-all focus-ring",
                      selected ? "border-gold bg-gold-pale shadow-glow-gold" : "border-border bg-surface hover:border-border-strong",
                    )}
                  >
                    <span className="block text-[11px] font-semibold uppercase text-text-muted">{day}</span>
                    <motion.span key={`${zone}-${time}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="block font-display text-xl font-semibold text-text">
                      {time}
                    </motion.span>
                  </button>
                );
              })}
            </div>

            <div className="mt-6 grid gap-3 rounded-2xl bg-surface-inset p-4 text-sm sm:grid-cols-2" aria-live="polite">
              <p className="flex items-center gap-2 text-text">
                <Clock className="h-4 w-4 text-brand" /> Class at <strong>{local.day} {local.time}</strong>
              </p>
              <p className="flex items-center gap-2 text-text-muted">
                <ShieldCheck className="h-4 w-4 text-trust" /> Cancel free until {cancelBy.day} {cancelBy.time}
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
