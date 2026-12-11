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
import { PageHeader } from "@repo/student-portal";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";

// ─── Types ───────────────────────────────────────────────────────────────────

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

// ─── Constants ───────────────────────────────────────────────────────────────

const NOTIFICATION_ICONS: Record<string, { icon: typeof Bell; color: string; bg: string }> = {
  SYSTEM:              { icon: Settings,      color: "text-brand",      bg: "bg-brand/10"   },
  BOOKING_UPDATE:      { icon: Calendar,      color: "text-trust",      bg: "bg-trust/10"   },
  PAYMENT_UPDATE:      { icon: CreditCard,    color: "text-gold-strong", bg: "bg-action/15" },
  CHAT_MESSAGE:        { icon: MessageSquare, color: "text-brand",      bg: "bg-brand/10"   },
  VERIFICATION_UPDATE: { icon: Shield,        color: "text-trust",      bg: "bg-trust/10"   },
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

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

/** Broadcasts the new unread count to the TopBar without a full page refetch. */
function broadcastUnreadCount(count: number) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("notifications-updated", { detail: { unreadCount: count } })
    );
  }
}

// ─── Toast component ─────────────────────────────────────────────────────────

function ToastList({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 max-w-sm">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-3 rounded-xl border px-4 py-3 shadow-md backdrop-blur-sm animate-in slide-in-from-right-4 duration-300 ${
            t.kind === "error"
              ? "bg-danger/10 border-danger/20 text-danger"
              : "bg-trust/10 border-trust/20 text-trust"
          }`}
        >
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <p className="text-sm font-medium flex-1">{t.message}</p>
          <button
            onClick={() => onDismiss(t.id)}
            className="flex-shrink-0 rounded-md p-1 hover:bg-black/10 transition-colors focus-ring"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function StudentNotifications() {
  const [filter, setFilter]               = useStickyState<"all" | "unread">("notifications:filter", "all");
  const [markingAll, setMarkingAll]       = useState(false);
  const [toasts, setToasts]               = useState<Toast[]>([]);
  // Track which individual notifications are currently being marked.
  const [markingIds, setMarkingIds]       = useState<Set<string>>(new Set());
  const toastIdRef                        = useRef(0);

  // Short freshness window and a visible-tab poll, because notifications are
  // time-sensitive — but a revisit paints the cached list, not a spinner.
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

  const notifications = useMemo(() => data?.notifications ?? [], [data]);

  // Optimistic writes land in the cache, so the bell badge and a later revisit
  // cannot disagree about what has been read.
  const setNotifications = useCallback(
    (next: Notification[]) => mutate({ ...(data ?? {}), notifications: next }),
    [data, mutate]
  );

  // Derived: always computed from the notifications array (single source of truth).
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  // ── Toast helpers ──────────────────────────────────────────────────────────

  const showToast = useCallback((message: string, kind: Toast["kind"] = "error") => {
    const id = String(++toastIdRef.current);
    setToasts((prev) => [...prev, { id, message, kind }]);
    // Auto-dismiss after 5 s.
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // ── Data fetching ──────────────────────────────────────────────────────────

  // Keep the bell badge in sync with the list, whether it came from the
  // network or from an optimistic write.
  useEffect(() => {
    if (data) broadcastUnreadCount(unreadCount);
  }, [unreadCount, data]);

  // ── Mark single as read (optimistic + rollback) ────────────────────────────

  const markAsRead = useCallback(async (id: string) => {
    // Prevent double-clicks.
    if (markingIds.has(id)) return;

    // Snapshot for rollback.
    const snapshot = notifications;

    // Optimistic update.
    setMarkingIds((prev) => new Set(prev).add(id));
    setNotifications(snapshot.map((n) => (n.id === id ? { ...n, isRead: true } : n)));

    try {
      const res = await fetch("/api/students/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ notificationId: id }),
      });

      if (!res.ok) throw new Error("Failed to mark notification as read.");
    } catch {
      // Rollback on failure.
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

  // ── Mark all as read (optimistic + rollback) ───────────────────────────────

  const markAllRead = useCallback(async () => {
    if (markingAll || unreadCount === 0) return;

    const snapshot = notifications;

    setMarkingAll(true);
    setNotifications(snapshot.map((n) => ({ ...n, isRead: true })));

    try {
      const res = await fetch("/api/students/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });

      if (!res.ok) throw new Error("Failed to mark all notifications as read.");
    } catch {
      // Rollback.
      setNotifications(snapshot);
      showToast("Could not mark all notifications as read. Please try again.");
    } finally {
      setMarkingAll(false);
    }
  }, [markingAll, unreadCount, notifications, showToast, setNotifications]);

  // ── Derived view ───────────────────────────────────────────────────────────

  const filtered = filter === "unread" ? notifications.filter((n) => !n.isRead) : notifications;

  const grouped = filtered.reduce((acc, notification) => {
    const group = getDateGroup(notification.createdAt);
    const items = acc.get(group) ?? [];
    items.push(notification);
    acc.set(group, items);
    return acc;
  }, new Map<string, Notification[]>());

  // ── Loading state ──────────────────────────────────────────────────────────

  // A spinner only when the list has never loaded in this session.
  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-12 h-12 rounded-full border-[3px] border-brand/20 border-t-brand animate-spin" />
            <div
              className="absolute inset-0 w-12 h-12 rounded-full border-[3px] border-transparent border-t-gold animate-spin"
              style={{ animationDirection: "reverse", animationDuration: "1.5s" }}
            />
          </div>
          <span className="text-sm text-text-muted font-medium">Loading notifications…</span>
        </div>
      </div>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────

  if (!data) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <Card className="max-w-md w-full">
          <CardContent className="p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-danger/10 flex items-center justify-center mx-auto mb-4">
              <AlertCircle className="w-8 h-8 text-danger" />
            </div>
            <h2 className="text-xl font-display font-bold text-text mb-2">Unable to load notifications</h2>
            <p className="text-text-muted mb-6">Check your connection and try again.</p>
            <Button
              onClick={() => void fetchNotifications()}
              variant="primary"
            >
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Main render ────────────────────────────────────────────────────────────

  return (
    <>
      {/* Toast notifications */}
      <ToastList toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-col gap-6 max-w-3xl w-full">
        {isStale && <StaleDataNotice onRetry={() => void fetchNotifications()} updatedAt={updatedAt} />}

        {/* ── Page header ── */}
        <PageHeader
          title="Notifications"
          description={
            unreadCount > 0
              ? `You have ${unreadCount} unread notification${unreadCount !== 1 ? "s" : ""}`
              : "You're all caught up!"
          }
          actions={
            unreadCount > 0 ? (
              <Button variant="outline" size="sm" onClick={markAllRead} isLoading={markingAll} className="cursor-pointer">
                <CheckCheck className="w-4 h-4" />
                Mark all as read
              </Button>
            ) : undefined
          }
        />

        {/* ── Filter tabs ── */}
        <div className="flex gap-1 rounded-lg border border-border bg-surface-inset p-1 w-fit">
          <button
            onClick={() => setFilter("all")}
            className={`px-5 py-2.5 rounded-md text-sm font-medium transition-all duration-200 focus-ring ${
              filter === "all" ? "bg-surface text-text shadow-sm" : "text-text-muted hover:text-text"
            }`}
          >
            All
          </button>
          <button
            onClick={() => setFilter("unread")}
            className={`px-5 py-2.5 rounded-md text-sm font-medium transition-all duration-200 focus-ring ${
              filter === "unread" ? "bg-surface text-text shadow-sm" : "text-text-muted hover:text-text"
            }`}
          >
            Unread
          </button>
        </div>

        {/* ── Notification list / empty state ── */}
        {filtered.length === 0 ? (
          <Card>
            <CardContent className="p-16 text-center flex flex-col items-center">
              <div className="w-20 h-20 rounded-3xl bg-surface-inset flex items-center justify-center mb-5">
                {filter === "unread" ? (
                  <CheckCheck className="w-9 h-9 text-trust" />
                ) : (
                  <Inbox className="w-9 h-9 text-text-subtle" />
                )}
              </div>
              <p className="text-lg font-semibold text-text mb-1">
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
            {Array.from(grouped.entries()).map(([group, items]) => (
              <div key={group} className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-text-subtle px-1 mb-3">
                  {group}
                </h3>
                <div className="space-y-2">
                  {items.map((notification) => {
                    const iconConfig = NOTIFICATION_ICONS[notification.type] ?? NOTIFICATION_ICONS.SYSTEM;
                    const Icon = iconConfig.icon;
                    const isMarking = markingIds.has(notification.id);

                    return (
                      <Card
                        key={notification.id}
                        className={`overflow-hidden transition-all duration-200 ${
                          !notification.isRead
                            ? "border-l-[3px] border-l-brand bg-surface hover:bg-surface-inset"
                            : "bg-surface hover:bg-surface-inset"
                        }`}
                      >
                        <CardContent className="p-4 flex items-start gap-4">
                          {/* Type icon */}
                          <div className={`p-2.5 rounded-xl ${iconConfig.bg} ${iconConfig.color} flex-shrink-0 mt-0.5`}>
                            <Icon className="w-4 h-4" />
                          </div>

                          {/* Content */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <h3
                                className={`text-sm ${
                                  !notification.isRead ? "font-semibold text-text" : "font-medium text-text-muted"
                                }`}
                              >
                                {notification.title}
                              </h3>
                              {/* Small blue dot for unread */}
                              {!notification.isRead && (
                                <div
                                  className="w-2 h-2 rounded-full bg-brand flex-shrink-0 animate-pulse"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <p className="text-sm text-text-muted mt-1 line-clamp-2 leading-relaxed">
                              {notification.message}
                            </p>
                            <p className="text-xs text-text-subtle mt-1.5 font-medium">
                              {timeAgo(notification.createdAt)}
                            </p>
                          </div>

                          {/* Mark as read button — only for unread notifications */}
                          {!notification.isRead && (
                            <button
                              className={`
                                flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium
                                border border-brand/20 text-brand bg-brand/5
                                hover:bg-brand hover:text-brand-on hover:border-brand focus-ring
                                transition-all duration-200 cursor-pointer
                                flex-shrink-0 self-center ml-2
                                disabled:opacity-50 disabled:cursor-not-allowed
                              `}
                              onClick={() => markAsRead(notification.id)}
                              disabled={isMarking}
                              title="Mark as read"
                              aria-label={`Mark "${notification.title}" as read`}
                            >
                              <CheckCheck className={`w-3.5 h-3.5 ${isMarking ? "animate-spin" : ""}`} />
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
    </>
  );
}
