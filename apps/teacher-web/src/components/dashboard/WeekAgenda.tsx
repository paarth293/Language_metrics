"use client";

import React, { useMemo, useState } from "react";
import { CalendarCheck2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { SessionRow } from "@/components/schedule/SessionRow";
import {
  type ScheduleSession,
  DAY_SHORT,
  addDays,
  formatRelativeStart,
  isSameDay,
  onCalendar,
} from "@/components/schedule/schedule-utils";

/**
 * Seven day buttons for the week, and the classes of whichever day is picked
 * underneath. Today is selected until the teacher picks another day.
 */
export function WeekAgenda({
  sessions,
  weekStart,
  now,
  nextStart,
}: {
  sessions: ScheduleSession[];
  weekStart: Date;
  now: number;
  /** ISO start of the next class, for the "Next: …" hint on an empty day. */
  nextStart?: string | null;
}) {
  const today = onCalendar(now);
  const [picked, setPicked] = useState<number | null>(null);

  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const date = addDays(weekStart, i);
        const list = sessions
          .filter((s) => isSameDay(onCalendar(s.scheduledStart), date))
          .sort((a, b) => Date.parse(a.scheduledStart) - Date.parse(b.scheduledStart));
        return { date, list };
      }),
    [sessions, weekStart]
  );

  const todayIndex = days.findIndex((d) => isSameDay(d.date, today));
  const selected = picked ?? (todayIndex === -1 ? 0 : todayIndex);
  const day = days[selected]!;
  const isToday = isSameDay(day.date, today);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Pick a day of this week">
        {days.map(({ date, list }, i) => {
          const on = i === selected;
          const todayCell = isSameDay(date, today);
          return (
            <button
              key={date.toISOString()}
              type="button"
              aria-pressed={on}
              aria-label={`${date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}, ${list.length} class${list.length === 1 ? "" : "es"}`}
              onClick={() => setPicked(i)}
              className={cn(
                "relative flex min-w-0 flex-col items-center gap-0.5 rounded-lg border px-1 py-2 transition-colors focus-ring",
                on
                  ? "border-brand bg-brand text-brand-on shadow-level-1"
                  : "border-transparent bg-surface-inset/60 text-text hover:border-border-strong hover:bg-surface-inset"
              )}
            >
              <span className={cn("text-[11px] font-medium uppercase tracking-wide", on ? "text-brand-on/80" : "text-text-muted")}>
                {DAY_SHORT[date.getDay()]}
              </span>
              <span className="text-[16px] font-semibold leading-6 tabular-nums">{date.getDate()}</span>
              <span className="flex h-1.5 items-center gap-0.5" aria-hidden>
                {Array.from({ length: Math.min(list.length, 3) }, (_, d) => (
                  <span key={d} className={cn("h-1.5 w-1.5 rounded-full", on ? "bg-brand-on/90" : "bg-brand")} />
                ))}
              </span>
              {todayCell && !on && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-action" aria-hidden />}
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold text-text">
          {isToday ? "Today" : day.date.toLocaleDateString("en-GB", { weekday: "long" })}
          <span className="ml-2 font-normal text-text-muted">
            {day.date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
          </span>
        </p>
        <span className="rounded-full bg-surface-inset px-2.5 py-1 text-[11px] font-semibold text-text-muted">
          {day.list.length} class{day.list.length === 1 ? "" : "es"}
        </span>
      </div>

      {day.list.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border-strong px-4 py-8 text-center">
          <CalendarCheck2 className="h-5 w-5 text-text-subtle" aria-hidden />
          <p className="text-[14px] font-semibold text-text">{isToday ? "No classes today" : "Nothing booked"}</p>
          <p className="text-[12px] text-text-muted">
            {nextStart ? `Next: ${formatRelativeStart(new Date(nextStart), now)}` : "New bookings will appear here."}
          </p>
        </div>
      ) : (
        <div className="-mx-1 max-h-[288px] space-y-2 overflow-y-auto px-1 py-0.5">
          {day.list.map((s) => (
            <SessionRow key={s.id} session={s} now={now} compact />
          ))}
        </div>
      )}
    </div>
  );
}
