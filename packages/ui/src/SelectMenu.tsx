"use client";

import React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "./cn";

/**
 * A single-choice dropdown for filtering or sorting a list. It is a native
 * <select> underneath, so keyboards, screen readers and phone pickers all work
 * without extra code.
 */
export function SelectMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  icon: Icon,
  className,
}: {
  /** Accessible name; not shown. */
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  icon?: React.ElementType;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex min-w-0 items-center", className)}>
      {Icon && <Icon className="pointer-events-none absolute left-3 h-4 w-4 text-text-muted" aria-hidden="true" />}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={cn(
          "h-11 w-full cursor-pointer appearance-none truncate rounded-lg border border-border-strong bg-surface pr-9 text-[13px] font-semibold text-text transition-colors hover:border-brand/50 focus-ring",
          Icon ? "pl-9" : "pl-3.5"
        )}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-text-muted" aria-hidden="true" />
    </span>
  );
}
