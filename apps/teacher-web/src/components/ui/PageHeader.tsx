import React from "react";
import { cn } from "@/lib/cn";

/**
 * Title block shared by every teacher page: one `<h1>`, an optional one-line
 * description, and page-level actions that drop below the title on phones.
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <div className="min-w-0">
        <h1 className="lm-page-title">{title}</h1>
        {description && <p className="mt-1.5 text-[14px] leading-5 text-text-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
