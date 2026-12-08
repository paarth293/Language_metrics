import React from "react";
import Link from "next/link";
import { ArrowUpRight, Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { Panel } from "./Panel";

export type SetupItem = {
  id: string;
  label: string;
  detail: string;
  href: string;
  done: boolean;
};

export type PendingTask = { count: number; href: string };

function Ring({ percent }: { percent: number }) {
  const r = 24;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-16 w-16 shrink-0" role="img" aria-label={`${percent}% complete`}>
      <svg viewBox="0 0 56 56" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="28" cy="28" r={r} fill="none" strokeWidth="5" className="stroke-surface-inset" />
        <circle
          cx="28"
          cy="28"
          r={r}
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          className={cn("transition-[stroke-dashoffset] duration-500", percent === 100 ? "stroke-trust" : "stroke-brand")}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - percent / 100)}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-mono text-[13px] font-semibold text-text">{percent}%</span>
    </div>
  );
}

/** What the teacher can do next: waiting bookings first, then the profile checklist. */
export function ActionCenter({ pending, setup }: { pending: PendingTask | null; setup: SetupItem[] }) {
  const done = setup.filter((s) => s.done).length;
  const percent = setup.length ? Math.round((done / setup.length) * 100) : 100;
  const todo = setup.filter((s) => !s.done);
  const allClear = !pending && todo.length === 0;

  return (
    <Panel title="Action center" subtitle={allClear ? "You're all set" : `${todo.length + (pending ? 1 : 0)} to do`}>
      <div className="flex items-center gap-4 rounded-lg bg-surface-inset/60 p-3">
        <Ring percent={percent} />
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-text">Profile strength</p>
          <p className="text-[12px] leading-4 text-text-muted">
            {percent === 100 ? "Students see a complete profile." : `${done} of ${setup.length} steps done. A complete profile gets more bookings.`}
          </p>
        </div>
      </div>

      <ul className="mt-3 space-y-0.5">
        {pending && (
          <li>
            <Link
              href={pending.href}
              className="group flex items-center gap-3 rounded-lg bg-action/10 px-3 py-2.5 transition-colors hover:bg-action/15 focus-ring"
            >
              <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-action px-1.5 text-[12px] font-bold text-action-on">
                {pending.count}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-5 text-text">
                  Pending booking{pending.count === 1 ? "" : "s"}
                </span>
                <span className="block truncate text-[12px] leading-4 text-text-muted">Waiting for your response</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-text-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </li>
        )}
        {setup.map((s) => (
          <li key={s.id}>
            <Link
              href={s.href}
              className="group flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-surface-inset focus-ring"
            >
              <span
                className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
                  s.done ? "border-trust bg-trust text-trust-on" : "border-border-strong text-transparent"
                )}
                aria-hidden
              >
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-[13px] font-semibold leading-5", s.done ? "text-text-muted line-through decoration-border-strong" : "text-text")}>
                  {s.label}
                </span>
                {!s.done && <span className="block truncate text-[12px] leading-4 text-text-muted">{s.detail}</span>}
              </span>
              <span className="sr-only">{s.done ? "Done" : "To do"}</span>
              {!s.done && (
                <ArrowUpRight className="h-4 w-4 shrink-0 text-text-subtle opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              )}
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
