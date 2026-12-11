"use client";

/** The header control for time zone and currency. */
import * as React from "react";
import { Globe2 } from "lucide-react";
import { listTimeZones, sameTimeZone, zoneTitle } from "@repo/localization";
import { cn } from "../cn";
import { useLocalePreferences, type PreferenceChange } from "./LocaleProvider";
import { CurrencySelect, RatesNote } from "./Price";

export function PreferencesMenu({ buttonClassName }: { buttonClassName?: string }) {
  const { provided, preferences, timeZone, detectedTimeZone, currency, save } = useLocalePreferences();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<{ error: string; retry?: PreferenceChange } | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);
  const zones = React.useMemo(() => (open ? listTimeZones(timeZone) : []), [open, timeZone]);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!provided) return null;
  const isTeacher = preferences?.role === "TEACHER";
  const followsDevice = !preferences?.timeZoneIsManual && Boolean(detectedTimeZone) && sameTimeZone(detectedTimeZone!, timeZone);

  const apply = async (change: PreferenceChange) => {
    setBusy(true);
    setProblem(null);
    const result = await save(change);
    setBusy(false);
    if (!result.ok) setProblem({ error: result.error, retry: result.conflicts ? { ...change, acknowledgeConflicts: true } : undefined });
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Time zone and currency (${timeZone}, ${currency})`}
        title="Time zone and currency"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12px] font-semibold text-text-muted transition-colors hover:bg-surface-inset hover:text-text focus-ring",
          buttonClassName
        )}
      >
        <Globe2 className="h-[18px] w-[18px]" aria-hidden />
        <span className="hidden sm:inline">{currency}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Time zone and currency"
          className="fixed left-3 right-3 top-[68px] z-50 rounded-xl border border-border bg-surface p-4 text-left shadow-level-2 sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-80"
        >
          <p className="text-[13px] font-bold text-text">Time zone</p>
          <select
            aria-label="Time zone"
            value={timeZone}
            disabled={busy}
            onChange={(e) => void apply({ timeZone: e.target.value, timeZoneSource: "manual" })}
            className="mt-1.5 h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px] text-text focus-ring"
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[12px] text-text-muted">All class times are shown in {zoneTitle(timeZone)}.</p>
          {detectedTimeZone && (
            <p className="mt-1 text-[12px] text-text-muted">
              This device: {zoneTitle(detectedTimeZone)}.{" "}
              {!followsDevice && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void apply({ timeZone: detectedTimeZone, timeZoneSource: "automatic" })}
                  className="font-semibold text-brand hover:underline focus-ring"
                >
                  Use automatically
                </button>
              )}
            </p>
          )}
          {isTeacher && (
            <p className="mt-1 text-[11px] text-text-subtle">Changing this moves your weekly open hours. Booked classes keep their time.</p>
          )}

          <div className="mt-4 border-t border-border pt-3">
            <CurrencySelect className="w-full justify-between text-[13px] font-bold text-text" label="Currency" />
            <RatesNote className="mt-2" settles={isTeacher ? "You are paid in INR." : "You pay in INR."} />
          </div>

          {problem && (
            <div role="alert" className="mt-3 rounded-lg bg-danger/10 p-2.5 text-[12px] text-danger">
              {problem.error}
              {problem.retry && (
                <button type="button" onClick={() => void apply(problem.retry!)} className="mt-1 block font-semibold underline focus-ring">
                  Change anyway and keep those classes
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
