"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, AlertCircle, Inbox, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { NotificationList } from "@repo/ui/NotificationList";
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

  // A skeleton shaped like the list, only when it has never loaded in this session.
  if (isLoading) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6" aria-busy="true" aria-label="Loading notifications">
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
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-16">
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

        <NotificationList
          items={filtered}
          onMarkRead={markAsRead}
          panel={{ id: tabPanelId("notifications", filter), labelledBy: tabId("notifications", filter) }}
          markingIds={markingIds}
          toolbar={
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
          }
          empty={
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
                <p className="max-w-sm text-sm text-text-muted">
                  {filter === "unread"
                    ? "No unread notifications. You're on top of things!"
                    : "You'll receive updates about bookings, payments, and more here."}
                </p>
              </CardContent>
            </Card>
          }
        />
      </div>
    </>
  );
}
