"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, Bell, CreditCard, MessageCircle, ShieldCheck, CalendarClock } from "lucide-react";
import { cn } from "@/lib/cn";
import { initials } from "@/components/schedule/schedule-utils";
import { Panel, panelLink } from "./Panel";
import { rupees, timeAgo } from "./dashboard-utils";

export type RecentBooking = {
  id: string;
  status: string;
  type: string;
  amount: number;
  createdAt: string;
  name: string;
  avatarUrl: string | null;
};

export type DashboardNotification = {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
};

const STATUS_TONE: Record<string, string> = {
  CONFIRMED: "bg-trust/10 text-trust",
  PENDING: "bg-action/15 text-gold-strong",
  CANCELLED: "bg-alert/10 text-alert",
};

const NOTIFICATION_ICON: Record<string, { icon: React.ElementType; tone: string }> = {
  BOOKING_UPDATE: { icon: CalendarClock, tone: "bg-brand/10 text-brand" },
  PAYMENT_UPDATE: { icon: CreditCard, tone: "bg-trust/10 text-trust" },
  CHAT_MESSAGE: { icon: MessageCircle, tone: "bg-action/15 text-gold-strong" },
  VERIFICATION_UPDATE: { icon: ShieldCheck, tone: "bg-trust/10 text-trust" },
  SYSTEM: { icon: Bell, tone: "bg-surface-inset text-text-muted" },
};

type Tab = "bookings" | "notifications";

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-surface-inset/60 px-4 py-10 text-center text-[13px] text-text-muted">{children}</p>;
}

/** Latest bookings and notifications in one place, switched with tabs. */
export function ActivityPanel({
  bookings,
  notifications,
  unread,
  now,
}: {
  bookings: RecentBooking[];
  notifications: DashboardNotification[];
  unread: number;
  now: number;
}) {
  const [tab, setTab] = useState<Tab>("bookings");
  const tabs: Array<{ id: Tab; label: string; badge?: number }> = [
    { id: "bookings", label: "Bookings" },
    { id: "notifications", label: "Notifications", badge: unread },
  ];

  return (
    <Panel
      title="Activity"
      subtitle={tab === "bookings" ? "Latest booking requests" : "What you may have missed"}
      action={
        <Link href={tab === "bookings" ? "/teacher/sessions" : "/teacher/notifications"} className={panelLink}>
          View all <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      }
    >
      <div role="tablist" aria-label="Activity" className="mb-3 inline-flex self-start rounded-lg bg-surface-inset p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`activity-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="activity-panel"
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                setTab(tab === "bookings" ? "notifications" : "bookings");
                document.getElementById(`activity-tab-${tab === "bookings" ? "notifications" : "bookings"}`)?.focus();
              }
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-semibold transition-colors focus-ring",
              tab === t.id ? "bg-surface text-text shadow-level-1" : "text-text-muted hover:text-text"
            )}
          >
            {t.label}
            {!!t.badge && (
              <span className="rounded-full bg-alert px-1.5 text-[10px] font-bold leading-4 text-alert-on" aria-label={`${t.badge} unread`}>
                {t.badge > 99 ? "99+" : t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      <div id="activity-panel" role="tabpanel" aria-labelledby={`activity-tab-${tab}`}>
        {tab === "bookings" ? (
          bookings.length === 0 ? (
            <Empty>New bookings will show up here.</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {bookings.map((b) => (
                <li key={b.id} className="flex items-center gap-3 py-3 first:pt-1 last:pb-0">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-[12px] font-bold text-brand">
                    {initials(b.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-semibold leading-5 text-text">{b.name}</p>
                    <p className="truncate text-[12px] leading-4 text-text-muted">
                      <span className="capitalize">{b.type.toLowerCase()}</span> booking · {timeAgo(b.createdAt, now)}
                    </p>
                  </div>
                  <span className="hidden w-20 shrink-0 text-right font-mono text-[13px] font-semibold tabular-nums text-text sm:block">
                    {rupees(b.amount)}
                  </span>
                  <span
                    className={cn(
                      "inline-flex w-[92px] shrink-0 items-center justify-center gap-1.5 rounded-full py-1 text-[11px] font-semibold",
                      STATUS_TONE[b.status] ?? "bg-surface-inset text-text-muted"
                    )}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current opacity-75" aria-hidden />
                    {b.status.charAt(0) + b.status.slice(1).toLowerCase()}
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : notifications.length === 0 ? (
          <Empty>You&apos;re all caught up.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {notifications.map((n) => {
              const meta = NOTIFICATION_ICON[n.type] ?? NOTIFICATION_ICON.SYSTEM!;
              return (
                <li key={n.id} className="flex items-start gap-3 py-3 first:pt-1 last:pb-0">
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", meta.tone)}>
                    <meta.icon className="h-4 w-4" strokeWidth={1.8} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-[14px] leading-5 text-text", n.isRead ? "font-medium" : "font-semibold")}>{n.title}</p>
                    <p className="line-clamp-2 text-[12px] leading-4 text-text-muted">{n.message}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="text-[11px] text-text-subtle">{timeAgo(n.createdAt, now)}</span>
                    {!n.isRead && <span className="h-2 w-2 rounded-full bg-brand" aria-label="Unread" />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
