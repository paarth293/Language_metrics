"use client";

import { dayOffsetInZone, formatInZone } from "@repo/localization";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  CheckCheck,
  AlertCircle,
  Calendar,
  CreditCard,
  MessageSquare,
  Shield,
  Settings,
  Inbox,
  X,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";

type Notification = {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
};

type Toast = {
  id: string;
  message: string;
  kind: "error" | "success";
};

const TILE = {
  brand: "bg-brand-subtle text-brand",
  success: "bg-[var(--status-success-bg)] text-[var(--status-success-fg)]",
  warning: "bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]",
} as const;

const NOTIFICATION_ICONS: Record<string, { icon: typeof Bell; tile: string }> = {
  SYSTEM: { icon: Settings, tile: TILE.brand },
  BOOKING_UPDATE: { icon: Calendar, tile: TILE.success },
  PAYMENT_UPDATE: { icon: CreditCard, tile: TILE.warning },
  CHAT_MESSAGE: { icon: MessageSquare, tile: TILE.brand },
  VERIFICATION_UPDATE: { icon: Shield, tile: TILE.success },
};

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatInZone(dateStr, { month: "short", day: "numeric" }, "en-IN");
}

function getDateGroup(dateStr: string): string {
  // Calendar days in the viewer's zone, so last night reads as yesterday.
  const days = dayOffsetInZone(new Date(), dateStr);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This Week";
  return "Earlier";
}

function broadcastUnreadCount(count: number) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("notifications-updated", { detail: { unreadCount: count } })
    );
  }
}

function ToastList({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-6 right-4 z-50 flex max-w-sm flex-col gap-3 sm:right-6" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={`flex items-start gap-3 rounded-xl border px-4 py-3 shadow-level-2 ${
            t.kind === "error"
              ? "border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]"
              : "border-[var(--status-success-edge)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]"
          }`}
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <p className="flex-1 text-sm font-medium">{t.message}</p>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="-m-2 inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-surface/60 focus-ring"
            aria-label="Dismiss notification message"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

type NotificationsPayload = { notifications: Notification[]; unreadCount?: number };

export default function TeacherNotifications() {
  const [filter, setFilter] = useStickyState<"all" | "unread">("teacher/notifications:filter", "all");
  const [markingAll, setMarkingAll] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [markingIds, setMarkingIds] = useState<Set<string>>(new Set());
  const toastIdRef = useRef(0);

  const showToast = useCallback((message: string, kind: Toast["kind"] = "error") => {
    const id = String(++toastIdRef.current);
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Notifications are time-sensitive, so the freshness window is short and
  // the list still polls while this tab is visible — but a revisit paints the
  // cached list rather than a spinner.
  const { data, error, isLoading, isStale, updatedAt, refetch, mutate } =
    useJsonResource<NotificationsPayload>("/api/teachers/notifications", {
      staleMs: 15_000,
      pollMs: 60_000,
    });

  const notifications = useMemo(() => data?.notifications ?? [], [data]);
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  // Optimistic writes go through the cache, so the TopBar badge and a later
  // revisit both see the same list.
  const setNotifications = useCallback(
    (next: Notification[]) => mutate({ ...(data ?? {}), notifications: next }),
    [data, mutate]
  );

  useEffect(() => {
    if (data) broadcastUnreadCount(unreadCount);
  }, [unreadCount, data]);

  const markAsRead = useCallback(async (id: string) => {
    if (markingIds.has(id)) return;
    const snapshot = notifications;

    setMarkingIds((prev) => new Set(prev).add(id));
    setNotifications(snapshot.map((n) => (n.id === id ? { ...n, isRead: true } : n)));

    try {
      const res = await fetchWithRefresh("/api/teachers/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ notificationId: id }),
      });

      if (!res.ok) throw new Error("Failed to mark notification as read.");
    } catch {
      setNotifications(snapshot);
      showToast("Could not mark notification as read. Please try again.");
    } finally {
      setMarkingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }, [notifications, markingIds, showToast, setNotifications]);

  const markAllRead = useCallback(async () => {
    if (markingAll || unreadCount === 0) return;
    const snapshot = notifications;

    setMarkingAll(true);
    setNotifications(snapshot.map((n) => ({ ...n, isRead: true })));

    try {
      const res = await fetchWithRefresh("/api/teachers/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });

      if (!res.ok) throw new Error("Failed to mark all notifications as read.");
    } catch {
      setNotifications(snapshot);
      showToast("Could not mark all notifications as read. Please try again.");
    } finally {
      setMarkingAll(false);
    }
  }, [markingAll, unreadCount, notifications, showToast, setNotifications]);

  const filtered = filter === "unread" ? notifications.filter((n) => !n.isRead) : notifications;

  const grouped = filtered.reduce((acc, notification) => {
    const group = getDateGroup(notification.createdAt);
    if (!acc[group]) acc[group] = [];
    acc[group].push(notification);
    return acc;
  }, {} as Record<string, Notification[]>);

  // A skeleton shaped like the list, only when it has never loaded in this session.
  if (isLoading) {
    return (
      <div className="flex w-full max-w-3xl flex-col gap-6" aria-busy="true" aria-label="Loading notifications">
        <div>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="mt-3 h-5 w-64" />
        </div>
        <Skeleton className="h-12 w-44" />
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonCard key={i} className="h-[88px]" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <Card className="max-w-md w-full">
          <CardContent className="p-8 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)]">
              <AlertCircle className="h-7 w-7 text-alert" aria-hidden="true" />
            </div>
            <h2 className="mb-2 text-xl font-bold text-text">Unable to load notifications</h2>
            <p className="text-text-muted mb-6">
              {error ? "Check your connection and try again." : ""}
            </p>
            <Button onClick={() => void refetch()} variant="primary">
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <>
      <ToastList toasts={toasts} onDismiss={dismissToast} />
      <div className="flex flex-col gap-6 max-w-3xl w-full">
        {isStale && <StaleDataNotice onRetry={() => void refetch()} updatedAt={updatedAt} />}

        <PageHeader
          title="Notifications"
          description={
            unreadCount > 0
              ? `You have ${unreadCount} unread notification${unreadCount !== 1 ? "s" : ""}`
              : "You're all caught up!"
          }
          actions={
            unreadCount > 0 ? (
              <Button variant="outline" onClick={markAllRead} isLoading={markingAll} className="gap-1.5">
                <CheckCheck className="h-4 w-4" aria-hidden="true" /> Mark all as read
              </Button>
            ) : undefined
          }
        />

        <Tabs
          label="Filter notifications"
          idPrefix="notifications"
          value={filter}
          onChange={setFilter}
          items={[
            { value: "all", label: "All" },
            { value: "unread", label: "Unread" },
          ]}
        />

        {/* Notification list */}
        <div role="tabpanel" id={tabPanelId("notifications", filter)} aria-labelledby={tabId("notifications", filter)}>
        {filtered.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center p-12 text-center sm:p-16">
              <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-xl border border-border bg-surface-inset">
                {filter === "unread" ? (
                  <CheckCheck className="h-8 w-8 text-[var(--status-success-fg)]" aria-hidden="true" />
                ) : (
                  <Inbox className="h-8 w-8 text-text-muted" aria-hidden="true" />
                )}
              </div>
              <p className="mb-1 text-lg font-semibold text-text">
                {filter === "unread" ? "All caught up!" : "No notifications yet"}
              </p>
              <p className="text-sm text-text-muted max-w-sm">
                {filter === "unread"
                  ? "No unread notifications. You're on top of things!"
                  : "You'll receive updates about bookings, payments, and more here."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {Object.entries(grouped).map(([group, items]) => (
              <div key={group} className="space-y-2">
                <h2 className="mb-3 px-1 text-[12px] font-bold uppercase tracking-[0.1em] text-text-muted">
                  {group}
                </h2>
                <div className="space-y-2">
                  {items.map((notification) => {
                    const iconConfig = NOTIFICATION_ICONS[notification.type] || NOTIFICATION_ICONS.SYSTEM;
                    const Icon = iconConfig.icon;
                    const isMarking = markingIds.has(notification.id);

                    return (
                      <Card
                        key={notification.id}
                        className={`overflow-hidden transition-colors duration-200 ${
                          !notification.isRead
                            ? "border-brand/35 bg-brand-subtle"
                            : "hover:bg-surface-inset"
                        }`}
                      >
                        <CardContent className="p-4 flex items-start gap-4">
                          <div className={`mt-0.5 flex-shrink-0 rounded-lg p-2.5 ${iconConfig.tile}`}>
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <h3 className={`text-sm ${!notification.isRead ? "font-semibold text-text" : "font-medium text-text-muted"}`}>
                                {notification.title}
                              </h3>
                              {!notification.isRead && (
                                <span className="lm-status" data-tone="info">Unread</span>
                              )}
                            </div>
                            <p className="text-sm text-text-muted mt-1 line-clamp-2 leading-relaxed">
                              {notification.message}
                            </p>
                            <p className="mt-1.5 text-[12px] font-medium text-text-muted">
                              {timeAgo(notification.createdAt)}
                            </p>
                          </div>

                          {!notification.isRead && (
                            <button
                              type="button"
                              className="ml-2 flex min-h-10 flex-shrink-0 cursor-pointer items-center gap-1.5 self-center rounded-lg border border-brand/40 bg-surface px-3 text-[13px] font-semibold text-brand transition-colors hover:border-brand hover:bg-brand hover:text-brand-on focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                              onClick={() => markAsRead(notification.id)}
                              disabled={isMarking}
                              aria-label={`Mark "${notification.title}" as read`}
                            >
                              <CheckCheck className={`h-3.5 w-3.5 ${isMarking ? "animate-spin" : ""}`} aria-hidden="true" />
                              {isMarking ? "Marking…" : "Mark as read"}
                            </button>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>
    </>
  );
}
