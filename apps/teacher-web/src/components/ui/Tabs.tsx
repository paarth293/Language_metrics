"use client";

import React, { useRef } from "react";
import { cn } from "@/lib/cn";

export interface TabItem<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ElementType;
}

export const tabId = (prefix: string, value: string) => `${prefix}-tab-${value}`;
export const tabPanelId = (prefix: string, value: string) => `${prefix}-panel-${value}`;

/**
 * Accessible tab list: roving tabindex, arrow/Home/End keys, aria-selected and
 * aria-controls. Render the matching `role="tabpanel"` with `tabPanelId` /
 * `tabId` so the two are linked.
 *
 * `variant="segmented"` is a pill group on an inset track; `variant="underline"`
 * is a page-level tab strip with a brand underline on the active tab.
 */
export function Tabs<T extends string>({
  label,
  idPrefix,
  items,
  value,
  onChange,
  variant = "segmented",
  className,
}: {
  label: string;
  idPrefix: string;
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: "segmented" | "underline";
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = items.length - 1;
    const next =
      e.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : e.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    onChange(items[next]!.value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        variant === "segmented"
          ? "inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-border bg-surface-inset p-1 hide-scrollbar"
          : "flex overflow-x-auto border-b border-border hide-scrollbar",
        className
      )}
    >
      {items.map((item, i) => {
        const selected = item.value === value;
        const Icon = item.icon;
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={tabId(idPrefix, item.value)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={tabPanelId(idPrefix, item.value)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-[14px] font-semibold transition-colors focus-ring",
              variant === "segmented"
                ? cn(
                    "min-h-10 rounded-lg px-4",
                    selected ? "bg-surface text-text shadow-level-1 ring-1 ring-border-strong" : "text-text-muted hover:text-text"
                  )
                : cn("min-h-11 px-5", selected ? "text-brand" : "text-text-muted hover:text-text")
            )}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
            {item.label}
            {variant === "underline" && selected && (
              <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-full bg-brand" aria-hidden="true" />
            )}
          </button>
        );
      })}
    </div>
  );
}
