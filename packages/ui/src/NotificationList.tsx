"use client";

import React, { useState } from "react";
import { Bell, Calendar, Check, CreditCard, MessageSquare, Settings, Shield } from "lucide-react";
import { dayOffsetInZone, formatInZone } from "@repo/localization";
import { cn } from "./cn";
import { SelectMenu } from "./SelectMenu";

export type NotificationItem = {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
};

const KINDS: Record<string, { label: string; icon: React.ElementType; tone: string }> = {
  BOOKING_UPDATE: { label: "Bookings", icon: Calendar, tone: "bg-trust/10 text-trust" },
  PAYMENT_UPDATE: { label: "Payments", icon: CreditCard, tone: "bg-action/15 text-gold-strong" },
  CHAT_MESSAGE: { label: "Messages", icon: MessageSquare, tone: "bg-brand/10 text-brand" },
  VERIFICATION_UPDATE: { label: "Verification", icon: Shield, tone: "bg-trust/10 text-trust" },
  SYSTEM: { label: "Account", icon: Settings, tone: "bg-brand/10 text-brand" },
};

const GROUPS = ["Today", "Yesterday", "This week", "Earlier"] as const;
const PAGE = 15;

function groupOf(iso: string): (typeof GROUPS)[number] {
  // Calendar days in the viewer's zone, so last night reads as yesterday.
  const days = dayOffsetInZone(new Date(), iso);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  return "Earlier";
}

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatInZone(iso, { month: "short", day: "numeric" }, "en-IN");
}

/**
 * Notifications as compact rows under date headings, with a dropdown to narrow
 * by type. Long histories open a page at a time.
 */
export function NotificationList({
  items,
  onMarkRead,
  markingIds,
  toolbar,
  empty,
  panel,
}: {
  /** Already narrowed to the All or Unread tab. */
  items: NotificationItem[];
  onMarkRead: (id: string) => void;
  markingIds?: ReadonlySet<string>;
  /** The All / Unread tabs, shown beside the type dropdown. */
  toolbar: React.ReactNode;
  /** Shown when `items` is empty. */
  empty: React.ReactNode;
  /** Ids that tie the list to its tabs. */
  panel: { id: string; labelledBy: string };
}) {
  const [type, setType] = useState("all");
  const [limit, setLimit] = useState(PAGE);

  const matching = items
    .filter((n) => type === "all" || n.type === type)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const visible = matching.slice(0, limit);
  const groups = GROUPS.map((label) => ({ label, rows: visible.filter((n) => groupOf(n.createdAt) === label) })).filter(
    (g) => g.rows.length > 0
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {toolbar}
        <SelectMenu
          label="Notification type"
          value={type}
          onChange={(v) => {
            setType(v);
            setLimit(PAGE);
          }}
          options={[{ value: "all", label: "All types" }, ...Object.entries(KINDS).map(([value, k]) => ({ value, label: k.label }))]}
          className="w-44"
        />
      </div>

      <div role="tabpanel" id={panel.id} aria-labelledby={panel.labelledBy} className="flex flex-col gap-5">
        {items.length === 0 ? (
          empty
        ) : matching.length === 0 ? (
          <p className="rounded-xl border border-border bg-surface px-6 py-12 text-center text-[14px] text-text-muted">
            No {KINDS[type]?.label.toLowerCase()} notifications here.
          </p>
        ) : (
          groups.map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-2 px-1 text-[12px] font-bold uppercase tracking-[0.1em] text-text-muted">{g.label}</h2>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-level-1">
                {g.rows.map((n) => {
                  const kind = KINDS[n.type] ?? { label: "Update", icon: Bell, tone: "bg-surface-inset text-text-muted" };
                  const marking = markingIds?.has(n.id) ?? false;
                  return (
                    <li key={n.id} className={cn("flex items-start gap-3 px-4 py-3", !n.isRead && "bg-brand/[0.05]")}>
                      <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", kind.tone)}>
                        <kind.icon className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className={cn("flex items-center gap-2 text-[14px] leading-5 text-text", n.isRead ? "font-medium" : "font-bold")}>
                          {!n.isRead && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" role="img" aria-label="Unread" />}
                          <span className="min-w-0">{n.title}</span>
                        </h3>
                        <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-text-muted">{n.message}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-[12px] leading-5 text-text-muted">{timeAgo(n.createdAt)}</span>
                        {!n.isRead && (
                          <button
                            type="button"
                            onClick={() => onMarkRead(n.id)}
                            disabled={marking}
                            aria-label={`Mark "${n.title}" as read`}
                            className="-mr-1.5 inline-flex min-h-8 items-center gap-1 rounded-lg px-1.5 text-[12px] font-semibold text-brand transition-colors hover:bg-brand/10 focus-ring disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="hidden sm:inline">{marking ? "Marking…" : "Mark read"}</span>
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}

        {matching.length > visible.length && (
          <button
            type="button"
            onClick={() => setLimit((l) => l + PAGE)}
            className="self-center rounded-lg border border-border-strong bg-surface px-4 py-2 text-[13px] font-semibold text-text transition-colors hover:bg-surface-inset focus-ring"
          >
            Show more ({matching.length - visible.length} older)
          </button>
        )}
      </div>
    </div>
  );
}
