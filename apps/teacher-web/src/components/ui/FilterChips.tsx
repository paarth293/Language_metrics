"use client";

import React from "react";
import { cn } from "@/lib/cn";

/**
 * A row of toggle chips for filtering a list (single choice). Each chip is a
 * button with `aria-pressed`; the group carries the accessible name.
 */
export function FilterChips<T extends string>({
  label,
  items,
  value,
  onChange,
  className,
}: {
  label: string;
  items: Array<{ value: T; label: React.ReactNode }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex gap-2 overflow-x-auto pb-1 hide-scrollbar sm:pb-0", className)}>
      {items.map((item) => {
        const pressed = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            aria-pressed={pressed}
            onClick={() => onChange(item.value)}
            className={cn(
              "inline-flex h-11 shrink-0 items-center rounded-lg border px-4 text-[13px] font-semibold transition-colors focus-ring",
              pressed
                ? "border-brand bg-brand text-brand-on"
                : "border-border-strong bg-surface text-text-muted hover:border-brand/50 hover:text-text"
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
