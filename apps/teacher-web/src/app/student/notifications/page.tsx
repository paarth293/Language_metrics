"use client";

import React, { useCallback, useState } from "react";
import { CheckCheck, AlertCircle, Inbox } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { DashboardSkeleton } from "@/components/dashboard/DashboardSkeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { NotificationList } from "@repo/ui/NotificationList";

type Notification = {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
};

export default function StudentNotifications() {
  const [filter, setFilter] = useStickyState<"all" | "unread">("student/notifications:filter", "all");
  const [markingAll, setMarkingAll] = useState(false);

  // Short freshness window and a visible-tab poll, because notifications are
  // time-sensitive — but a revisit paints the cached list, not a skeleton.
  const {
    data,
    isLoading,
    isStale,
    updatedAt,
    refetch: fetchNotifications,
    mutate,
  } = useJsonResource<{ notifications: Notification[]; unreadCount?: number }>(
    "/api/students/notifications",
    { staleMs: 15_000, pollMs: 60_000 }
  );

  const notifications = data?.notifications ?? [];
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  // Optimistic writes land in the cache, so the TopBar badge and a later
  // revisit cannot disagree about what has been read.
  const setNotifications = useCallback(
    (next: Notification[]) => mutate({ ...(data ?? {}), notifications: next }),
    [data, mutate]
  );

  const markAsRead = async (id: string) => {
    try {
      await fetch("/api/students/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ notificationId: id }),
      });
      setNotifications(notifications.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {}
  };

  const markAllRead = async () => {
    setMarkingAll(true);
    try {
      await fetch("/api/students/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });
      setNotifications(notifications.map((n) => ({ ...n, isRead: true })));
    } catch {} finally {
      setMarkingAll(false);
    }
  };

  const filtered = filter === "unread" ? notifications.filter((n) => !n.isRead) : notifications;

  // A skeleton only when the list has never loaded in this session.
  if (isLoading) {
    return (
      <div className="mx-auto w-full max-w-4xl py-8">
        <DashboardSkeleton />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center min-h-[50vh] max-w-3xl w-full">
        <Card className="max-w-md w-full border border-border/50 shadow-sm bg-surface">
          <CardContent className="p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-alert/10 flex items-center justify-center mx-auto mb-4 border border-alert/20">
              <AlertCircle className="w-8 h-8 text-alert" />
            </div>
            <h2 className="text-[20px] font-display font-bold text-text mb-2 leading-tight">Unable to load notifications</h2>
            <p className="text-[14px] text-text-muted mb-6">Check your connection and try again.</p>
            <Button onClick={() => void fetchNotifications()} variant="primary" className="shadow-sm">
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-16">
      {isStale && <StaleDataNotice onRetry={() => void fetchNotifications()} updatedAt={updatedAt} />}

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
          panel={{ id: tabPanelId("student-notifications", filter), labelledBy: tabId("student-notifications", filter) }}
        toolbar={
          <Tabs
            label="Filter notifications"
            idPrefix="student-notifications"
            value={filter}
            onChange={setFilter}
            items={[
              { value: "all", label: `All (${notifications.length})` },
              { value: "unread", label: `Unread (${unreadCount})` },
            ]}
          />
        }
        empty={
          <Card>
            <CardContent className="flex flex-col items-center p-12 text-center sm:p-16">
              <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-xl border border-border bg-surface-inset">
                {filter === "unread" ? (
                  <CheckCheck className="h-8 w-8 text-trust" aria-hidden="true" />
                ) : (
                  <Inbox className="h-8 w-8 text-text-muted" aria-hidden="true" />
                )}
              </div>
              <p className="mb-1 text-lg font-semibold text-text">
                {filter === "unread" ? "All caught up!" : "No notifications yet"}
              </p>
              <p className="max-w-sm text-sm text-text-muted">
                {filter === "unread"
                  ? "You have no unread notifications."
                  : "You'll receive updates about bookings, payments, and more here."}
              </p>
            </CardContent>
          </Card>
        }
      />
    </div>
  );
}
