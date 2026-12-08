import React from "react";
import { cn } from "@/lib/cn";

export function Panel({
  title,
  subtitle,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-xl border border-border bg-surface shadow-level-1", className)}>
      <header className="flex min-h-[64px] items-start justify-between gap-3 px-5 pb-3 pt-5">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold leading-5 tracking-[-0.01em] text-text">{title}</h2>
          {subtitle && <p className="mt-0.5 truncate text-[12px] leading-4 text-text-muted">{subtitle}</p>}
        </div>
        {action}
      </header>
      <div className={cn("flex min-h-0 flex-1 flex-col px-5 pb-5", bodyClassName)}>{children}</div>
    </section>
  );
}

export const panelLink =
  "-my-3 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-1 text-[12px] font-semibold text-brand hover:underline focus-ring md:-my-1 md:min-h-8";
