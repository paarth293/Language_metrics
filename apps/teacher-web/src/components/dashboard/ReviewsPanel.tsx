import React from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/cn";
import { initials } from "@/components/schedule/schedule-utils";
import { Panel } from "./Panel";
import { timeAgo } from "./dashboard-utils";

export type RecentReview = {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  name: string;
  avatarUrl: string | null;
};

function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("h-3.5 w-3.5", n <= Math.round(value) ? "fill-action text-action" : "text-border-strong")} aria-hidden />
      ))}
    </span>
  );
}

export function ReviewsPanel({
  average,
  total,
  breakdown,
  reviews,
  now,
}: {
  average: number;
  total: number;
  breakdown: Record<string, number>;
  reviews: RecentReview[];
  now: number;
}) {
  return (
    <Panel title="Student feedback" subtitle={total ? `${total} review${total === 1 ? "" : "s"}` : "Ratings from your students"}>
      {total === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border-strong px-4 py-8 text-center">
          <Star className="h-5 w-5 text-text-subtle" aria-hidden />
          <p className="text-[14px] font-semibold text-text">No reviews yet</p>
          <p className="max-w-[220px] text-[12px] text-text-muted">Students can rate you after a completed class.</p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-10">
          <div className="flex items-center gap-5">
            <div className="shrink-0 text-center">
              <p className="font-mono text-[34px] font-semibold leading-none tracking-[-0.04em] text-text">{average.toFixed(1)}</p>
              <Stars value={average} className="mt-2" />
            </div>
            <ul className="min-w-0 flex-1 space-y-1.5" aria-label="Reviews by star rating">
              {[5, 4, 3, 2, 1].map((star) => {
                const count = breakdown[String(star)] ?? 0;
                return (
                  <li key={star} className="flex items-center gap-2 text-[11px] text-text-muted">
                    <span className="w-3 text-right tabular-nums">{star}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-inset">
                      <span className="block h-full rounded-full bg-action" style={{ width: `${total ? (count / total) * 100 : 0}%` }} />
                    </span>
                    <span className="w-6 text-right tabular-nums">{count}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          {reviews.length > 0 && (
            <ul className="divide-y divide-border border-t border-border pt-1 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
              {reviews.slice(0, 3).map((r) => (
                <li key={r.id} className="py-3 first:pt-2 last:pb-0 lg:first:pt-0">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand/10 text-[10px] font-bold text-brand">
                      {initials(r.name)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-text">{r.name}</span>
                    <span className="shrink-0 text-[11px] text-text-subtle">{timeAgo(r.createdAt, now)}</span>
                  </div>
                  <Stars value={r.rating} className="mt-1.5" />
                  {r.comment && <p className="mt-1 line-clamp-2 text-[12px] leading-4 text-text-muted">{r.comment}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}
