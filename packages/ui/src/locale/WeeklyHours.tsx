"use client";

/**
 * A teacher's weekly hours: on the viewer's clock by default, and one click
 * away on the teacher's. The zone being shown is always named.
 */
import * as React from "react";
import { Globe2 } from "lucide-react";
import { isValidTimeZone, sameTimeZone, weeklyHoursInZone, zoneTitle, type WeeklyWindow } from "@repo/localization";
import { cn } from "../cn";
import { useLocalePreferences } from "./LocaleProvider";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function WeeklyHours({
  windows,
  teacherTimeZone,
  emptyText = "No availability set",
  className,
}: {
  windows: WeeklyWindow[];
  teacherTimeZone: string | null | undefined;
  emptyText?: string;
  className?: string;
}) {
  const mine = useLocalePreferences().timeZone;
  const [asTeacher, setAsTeacher] = React.useState(false);

  if (windows.length === 0) return <p className={cn("text-[13px] text-text-muted", className)}>{emptyText}</p>;

  const teacherZone = teacherTimeZone && isValidTimeZone(teacherTimeZone) ? teacherTimeZone : null;
  const differs = teacherZone !== null && !sameTimeZone(teacherZone, mine);
  const shownZone = differs && !asTeacher ? mine : (teacherZone ?? mine);
  const shown = weeklyHoursInZone(windows, teacherZone ?? mine, shownZone);

  return (
    <div className={cn("space-y-3", className)}>
      <div className="space-y-1 text-[12px] text-text-muted">
        <p>
          {!differs ? "Times in " : asTeacher ? "Teacher's time: " : "Your time: "}
          <strong className="font-semibold text-text">{zoneTitle(shownZone)}</strong>
        </p>
        {differs && (
          <button
            type="button"
            aria-pressed={asTeacher}
            onClick={() => setAsTeacher((v) => !v)}
            className="inline-flex items-center gap-1 rounded font-semibold text-brand hover:underline focus-ring"
          >
            <Globe2 className="h-3 w-3" aria-hidden />
            {asTeacher ? "Show in my time" : "Show teacher's time"}
          </button>
        )}
      </div>
      {[1, 2, 3, 4, 5, 6, 0].map((day) => {
        const slots = shown.filter((s) => s.dayOfWeek === day);
        if (slots.length === 0) return null;
        return (
          <div key={day}>
            <div className="mb-1 text-[12px] font-semibold text-text-muted">{DAYS.at(day)}</div>
            <div className="flex flex-wrap gap-1.5">
              {slots.map((slot) => (
                <span
                  key={`${slot.startTime}-${slot.endTime}`}
                  className="rounded-md bg-trust/10 px-2.5 py-1 text-[12px] font-semibold tabular-nums text-trust"
                >
                  {slot.startTime} – {slot.endTime}
                  {slot.endsNextDay && " (next day)"}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
