"use client";

/** One click to see what a class time is on the other person's clock. */
import * as React from "react";
import { Globe2 } from "lucide-react";
import { formatDateTimeWithZone, isValidTimeZone, sameTimeZone } from "@repo/localization";
import { cn } from "../cn";
import { useLocalePreferences } from "./LocaleProvider";

export function OtherZoneTime({
  at,
  timeZone,
  who,
  className,
  inverse,
}: {
  /** The class instant (ISO). */
  at: string | Date;
  /** The other person's IANA zone; nothing is rendered without one. */
  timeZone: string | null | undefined;
  who: "teacher" | "student";
  className?: string;
  /** On a dark surface. */
  inverse?: boolean;
}) {
  const mine = useLocalePreferences().timeZone;
  const [open, setOpen] = React.useState(false);
  if (!timeZone || !isValidTimeZone(timeZone) || sameTimeZone(timeZone, mine)) return null;
  return (
    <span className={cn("relative z-10 inline-block text-[12px]", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={cn("inline-flex items-center gap-1 rounded font-semibold hover:underline focus-ring", inverse ? "text-gold-soft" : "text-brand")}
      >
        <Globe2 className="h-3 w-3" aria-hidden />
        {open ? "Hide" : "Show"} {who}&apos;s time
      </button>
      {open && (
        <span role="status" className={cn("mt-0.5 block font-normal", inverse ? "text-cream/75" : "text-text-muted")}>
          For the {who}: {formatDateTimeWithZone(at, timeZone)}
        </span>
      )}
    </span>
  );
}
