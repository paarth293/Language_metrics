"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { formatInr, formatInrCompact } from "@/lib/format";
import type { TrendPoint } from "./types";

const emptySubscribe = () => () => {};

interface PlatformPulseChartProps {
  data: TrendPoint[];
  preview?: boolean;
  /** Pre-formatted all-time total, shown as the headline figure. */
  totalRevenue: string;
}

const WIDTH = 680;
const HEIGHT = 250;
const PADDING = { top: 18, right: 16, bottom: 34, left: 56 };

/** Revenue in paise for a point; falls back to the legacy thousands field. */
const paiseOf = (point: TrendPoint) => point.currentPaise ?? point.current * 100_000;

function chartPath(values: number[], maxValue: number, close = false): string {
  const innerWidth = WIDTH - PADDING.left - PADDING.right;
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const points = values.map((value, index) => {
    const x = PADDING.left + (index / Math.max(values.length - 1, 1)) * innerWidth;
    const y = PADDING.top + innerHeight - (value / maxValue) * innerHeight;
    return [x, y] as const;
  });

  if (!points.length) return "";
  const line = points.map(([x, y], index) => `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  if (!close) return line;
  const last = points[points.length - 1];
  const first = points[0];
  const baseline = HEIGHT - PADDING.bottom;
  return `${line} L ${last[0].toFixed(1)} ${baseline} L ${first[0].toFixed(1)} ${baseline} Z`;
}

export function PlatformPulseChart({ data, preview = false, totalRevenue }: PlatformPulseChartProps) {
  const [activeIndex, setActiveIndex] = useState(Math.max(data.length - 1, 0));
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const reduceMotion = useReducedMotion();
  const skipAnimation = mounted && Boolean(reduceMotion);

  const current = useMemo(() => data.map(paiseOf), [data]);
  const hasPrevious = data.some((point) => point.previous > 0);
  const previous = useMemo(() => data.map((point) => point.previous * 100_000), [data]);
  const periodTotal = useMemo(() => current.reduce((sum, value) => sum + value, 0), [current]);

  // Round the axis ceiling to a tidy value so the tick labels are distinct and meaningful.
  const maxValue = useMemo(() => {
    const raw = Math.max(...current, ...(hasPrevious ? previous : []), 1);
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    return Math.ceil(raw / magnitude) * magnitude;
  }, [current, previous, hasPrevious]);

  const currentPath = useMemo(() => chartPath(current, maxValue), [current, maxValue]);
  const currentArea = useMemo(() => chartPath(current, maxValue, true), [current, maxValue]);
  const previousPath = useMemo(() => chartPath(previous, maxValue), [previous, maxValue]);
  const innerWidth = WIDTH - PADDING.left - PADDING.right;
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const activePoint = data.at(activeIndex) ?? data[data.length - 1];
  const rangeLabel = data.length ? `${data[0].label} – ${data[data.length - 1].label}` : "No data";
  const labelIndexes = new Set([0, Math.floor((data.length - 1) / 2), data.length - 1]);

  return (
    <section className="lm-panel min-w-0 p-6" aria-labelledby="platform-pulse-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <p className="lm-kicker">Revenue trend</p>
            <span className={preview ? "lm-status lm-status--neutral" : "lm-status lm-status--success"}>{preview ? "No payments yet" : "Live"}</span>
          </div>
          <h2 id="platform-pulse-title" className="mt-2 text-[16px] font-bold tracking-[-0.02em] text-[var(--text)]">Revenue performance</h2>
          <p className="lm-body-copy mt-1">Successful payments collected per day, last {data.length} days.</p>
        </div>
        <div className="flex items-center gap-4 text-[12px] font-semibold text-[var(--text-muted)]">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[var(--chart-1)]" aria-hidden="true" />Revenue</span>
          {hasPrevious ? (
            <span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-[var(--chart-muted)]" aria-hidden="true" />Previous period</span>
          ) : null}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <div className="flex items-baseline gap-2">
          <span className="lm-mono text-[25px] font-semibold tracking-[-0.04em] text-[var(--text)]">{formatInrCompact(periodTotal)}</span>
          <span className="text-[12px] text-[var(--text-muted)]">in this period</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="lm-mono text-[14px] font-semibold text-[var(--text)]">{totalRevenue}</span>
          <span className="text-[12px] text-[var(--text-muted)]">all time</span>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto" role="group" aria-label="Revenue trend chart">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full min-w-[560px]" role="img" aria-label={`Daily revenue, ${rangeLabel}`}>
          <defs>
            <linearGradient id="lmPulseFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const y = PADDING.top + innerHeight - fraction * innerHeight;
            return <line key={fraction} x1={PADDING.left} x2={WIDTH - PADDING.right} y1={y} y2={y} className="lm-chart-grid" />;
          })}
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const y = PADDING.top + innerHeight - fraction * innerHeight + 4;
            return <text key={fraction} x={PADDING.left - 8} y={y} textAnchor="end" className="lm-chart-label">{formatInrCompact(maxValue * fraction)}</text>;
          })}
          <motion.path d={currentArea} fill="url(#lmPulseFill)" stroke="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: skipAnimation ? 0 : 0.5 }} />
          {hasPrevious ? (
            <motion.path d={previousPath} fill="none" stroke="var(--chart-muted)" strokeWidth="1.75" strokeDasharray="5 5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: skipAnimation ? 0 : 0.9, ease: "easeOut" }} />
          ) : null}
          <motion.path d={currentPath} fill="none" stroke="var(--chart-1)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: skipAnimation ? 0 : 1.1, ease: "easeOut" }} />
          {data.map((point, index) => {
            const x = PADDING.left + (index / Math.max(data.length - 1, 1)) * innerWidth;
            const y = PADDING.top + innerHeight - ((current.at(index) ?? 0) / maxValue) * innerHeight;
            return (
              <circle
                key={point.label}
                cx={x}
                cy={y}
                r={activeIndex === index ? 5.5 : 3.5}
                fill="var(--surface)"
                stroke="var(--chart-1)"
                strokeWidth={activeIndex === index ? 3 : 2}
                tabIndex={0}
                aria-label={`${point.label}: ${formatInr(current.at(index) ?? 0)}`}
                onFocus={() => setActiveIndex(index)}
                onMouseEnter={() => setActiveIndex(index)}
                className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
              />
            );
          })}
          {data.map((point, index) => {
            if (!labelIndexes.has(index)) return null;
            const x = PADDING.left + (index / Math.max(data.length - 1, 1)) * innerWidth;
            const anchor = index === 0 ? "start" : index === data.length - 1 ? "end" : "middle";
            return <text key={`label-${point.label}`} x={x} y={HEIGHT - 10} textAnchor={anchor} className="lm-chart-label">{point.label}</text>;
          })}
        </svg>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-[12px] text-[var(--text-muted)]">
        <span>{rangeLabel} · INR</span>
        <span className="font-semibold text-[var(--text)]">{activePoint ? `${activePoint.label} · ${formatInr(paiseOf(activePoint))}` : ""}</span>
      </div>
    </section>
  );
}
