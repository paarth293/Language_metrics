"use client";

import { useId } from "react";

/** A labelled native range input: keyboard, touch and screen readers work out of the box. */
export function RangeField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  display,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  display: string;
}) {
  const id = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-sm font-semibold text-text-muted">{label}</label>
        <output htmlFor={id} className="font-display text-lg font-semibold text-text">{display}</output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={display}
        onChange={(e) => onChange(Number(e.target.value))}
        className={
          "h-2 w-full cursor-pointer appearance-none rounded-full focus-ring " +
          "[&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full " +
          "[&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-surface [&::-webkit-slider-thumb]:bg-gold [&::-webkit-slider-thumb]:shadow-md " +
          "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-4 " +
          "[&::-moz-range-thumb]:border-surface [&::-moz-range-thumb]:bg-gold"
        }
        style={{ background: `linear-gradient(to right, var(--brand-gold) ${fill}%, var(--surface-inset) ${fill}%)` }}
      />
    </div>
  );
}
