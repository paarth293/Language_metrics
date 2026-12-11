"use client";

import { formatInZone } from "@repo/localization";
import React, { useState } from "react";
import { cn } from "@/lib/cn";
import { percentChange, rupees, rupeesCompact } from "./dashboard-utils";

export type EarningsPoint = { monthStart: string; earnings: number; bookings: number };

const monthName = (iso: string, long = false) =>
  formatInZone(iso, { month: long ? "long" : "short" });

/**
 * Six months of earnings as accessible HTML bars (each one focusable, so the
 * tooltip works from the keyboard). The last bar is the current month.
 */
export function EarningsChart({ points }: { points: EarningsPoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const last = points.length - 1;
  const shown = active ?? last;

  const max = Math.max(...points.map((p) => p.earnings), 0);
  // Four equal gridline steps, each a round 1 / 2 / 2.5 / 5 x 10^k, so the
  // axis reads ₹0, ₹25k, ₹50k… and the tallest bar never touches the top.
  const rawStep = max > 0 ? max / 4 : 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * magnitude >= rawStep) ?? 10) * magnitude;
  const top = step * 4;
  const ticks = [4, 3, 2, 1, 0].map((n) => Math.round(step * n));

  const current = points[shown]!;
  const previous = shown > 0 ? points[shown - 1]!.earnings : 0;
  const change = percentChange(current.earnings, previous);
  const total = points.reduce((n, p) => n + p.earnings, 0);

  if (total === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong px-4 py-10 text-center">
        <p className="text-[14px] font-semibold text-text">No earnings yet</p>
        <p className="max-w-xs text-[12px] text-text-muted">Completed classes show up here, month by month.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-[12px] font-medium text-text-muted">{monthName(current.monthStart, true)}</p>
          <p className="lm-figure mt-1 text-[28px] font-semibold leading-none text-text" aria-live="polite">
            {rupees(current.earnings)}
          </p>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-muted">
          {change !== null && (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 font-semibold",
                change > 0 ? "bg-trust/10 text-trust" : change < 0 ? "bg-alert/10 text-alert" : "bg-surface-inset text-text-muted"
              )}
            >
              {change > 0 ? "+" : ""}
              {change}%
            </span>
          )}
          <span>
            {current.bookings} class{current.bookings === 1 ? "" : "es"}
            {change !== null && " · vs previous month"}
          </span>
        </div>
      </div>

      <div className="flex min-h-[200px] flex-1 gap-3">
        <div className="flex w-12 shrink-0 flex-col justify-between pb-7 text-right text-[11px] tabular-nums leading-none text-text-subtle" aria-hidden>
          {ticks.map((t, i) => (
            <span key={i}>{rupeesCompact(t)}</span>
          ))}
        </div>
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="pointer-events-none absolute inset-x-0 top-1.5 bottom-7 flex flex-col justify-between" aria-hidden>
            {ticks.map((_, i) => (
              <div key={i} className={cn("border-t", i === ticks.length - 1 ? "border-border-strong" : "border-dashed border-border")} />
            ))}
          </div>
          <div
            className="relative grid flex-1 gap-2 sm:gap-4"
            style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}
            role="list"
            aria-label="Earnings by month"
          >
            {points.map((p, i) => {
              const isLast = i === last;
              const pct = top > 0 ? (p.earnings / top) * 100 : 0;
              return (
                <button
                  key={p.monthStart}
                  type="button"
                  role="listitem"
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  aria-label={`${monthName(p.monthStart, true)}: ${rupees(p.earnings)} from ${p.bookings} class${p.bookings === 1 ? "" : "es"}`}
                  className="group flex min-w-6 flex-col items-center justify-end pt-1.5 focus-ring rounded-md"
                >
                  <div className="flex w-full flex-1 flex-col items-center justify-end pb-0">
                    <div
                      className={cn(
                        "w-full max-w-[56px] rounded-t-md transition-all duration-300",
                        i === shown ? (isLast ? "bg-brand" : "bg-brand/70") : isLast ? "bg-brand/80" : "bg-brand/25 group-hover:bg-brand/50"
                      )}
                      style={{ height: p.earnings > 0 ? `max(${pct}%, 6px)` : "3px", opacity: p.earnings > 0 ? 1 : 0.35 }}
                    />
                  </div>
                  <span className={cn("mt-2 h-5 text-[12px] leading-5", i === shown ? "font-bold text-text" : "font-medium text-text-muted")}>
                    {monthName(p.monthStart)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
