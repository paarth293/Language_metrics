import React from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { Sparkline } from "./Sparkline";

export interface MetricTrend {
  direction: "up" | "down" | "flat";
  label: string;
}

export interface MetricCardProps {
  label: string;
  value: string | number;
  /** Small caption under the value. */
  helper?: string;
  /** Change against the previous period, shown as a coloured chip. */
  trend?: MetricTrend | null;
  /** A short series drawn along the bottom edge. */
  spark?: number[];
  icon: React.ElementType;
  accentColor?: string;
  accentBg?: string;
  /** Navy card for the one metric that matters most. */
  highlight?: boolean;
}

const TREND_STYLE = {
  up: { chip: "bg-trust/10 text-trust", Icon: ArrowUpRight },
  down: { chip: "bg-alert/10 text-alert", Icon: ArrowDownRight },
  flat: { chip: "bg-surface-inset text-text-muted", Icon: ArrowRight },
} as const;

export function MetricCard({
  label,
  value,
  helper,
  trend,
  spark,
  icon: Icon,
  accentColor = "var(--color-action)",
  accentBg = "var(--color-action-subtle)",
  highlight,
}: MetricCardProps) {
  const t = trend ? TREND_STYLE[trend.direction] : null;

  return (
    <article
      className={cn(
        "group relative flex min-h-[112px] flex-col justify-between gap-2 overflow-hidden rounded-xl border p-4 shadow-level-1 sm:min-h-[132px] sm:gap-3 sm:p-5 transition-shadow duration-200 hover:shadow-level-2",
        highlight ? "border-gold/30 bg-navy text-cream" : "border-border bg-surface"
      )}
    >
      <div className="relative flex items-center justify-between gap-3">
        <p className={cn("line-clamp-2 text-[13px] font-medium leading-4 sm:truncate sm:leading-5", highlight ? "text-cream/75" : "text-text-muted")}>{label}</p>
        <span
          className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg sm:h-9 sm:w-9", highlight && "bg-cream/10 text-gold")}
          style={highlight ? undefined : { backgroundColor: accentBg, color: accentColor }}
        >
          <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
        </span>
      </div>

      <div className="relative flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className={cn("lm-figure text-[24px] font-semibold leading-none [overflow-wrap:anywhere] sm:text-[28px]", highlight ? "text-cream" : "text-text")}>
            {value}
          </p>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {t && trend && (
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                  highlight ? "bg-cream/10 text-gold-soft" : t.chip
                )}
              >
                <t.Icon className="h-3 w-3" aria-hidden />
                {trend.label}
              </span>
            )}
            {helper && <p className={cn("text-[12px] leading-4", highlight ? "text-cream/60" : "text-text-muted")}>{helper}</p>}
          </div>
        </div>
        {spark && spark.length > 1 && spark.some((v) => v > 0) && (
          <Sparkline
            values={spark}
            color={highlight ? "var(--color-gold)" : accentColor}
            className="h-10 w-14 shrink-0 opacity-80 2xl:w-20 transition-opacity group-hover:opacity-100"
          />
        )}
      </div>
    </article>
  );
}
