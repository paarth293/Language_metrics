"use client";

import React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "./cn";

/**
 * A card that opens and closes: the title is always visible, the detail only
 * when asked for. Built on <details>, so it works with the keyboard and stays
 * findable with the browser's search.
 */
export function Disclosure({
  title,
  meta,
  icon: Icon,
  aside,
  defaultOpen = false,
  children,
  className,
}: {
  title: string;
  /** One line under the title that says what is inside. */
  meta?: React.ReactNode;
  icon?: React.ElementType;
  /** A figure or badge shown at the right, visible while closed. */
  aside?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <details className={cn("group/disclosure rounded-xl border border-border bg-surface shadow-level-1", className)} open={defaultOpen || undefined}>
      <summary className="flex min-h-[60px] cursor-pointer list-none items-center gap-3 rounded-xl px-5 py-3 transition-colors hover:bg-surface-inset/60 focus-ring [&::-webkit-details-marker]:hidden">
        {Icon && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span role="heading" aria-level={2} className="block text-[14px] font-bold leading-5 text-text">
            {title}
          </span>
          {meta && <span className="mt-0.5 block text-[12px] leading-4 text-text-muted">{meta}</span>}
        </span>
        {aside && <span className="shrink-0">{aside}</span>}
        <ChevronDown className="h-4 w-4 shrink-0 text-text-muted transition-transform group-open/disclosure:rotate-180" aria-hidden="true" />
      </summary>
      <div className="border-t border-border px-5 py-4">{children}</div>
    </details>
  );
}
