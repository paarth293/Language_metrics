"use client";

import type { User } from "@/types";
import React, { useState, useEffect, useSyncExternalStore } from "react";
import { Bell, Menu, Search, Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import Link from "next/link";
import { CommandPalette } from "./CommandPalette";
import { NotificationsPanel } from "@repo/student-portal";
import { PreferencesMenu } from "@repo/ui/locale";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import type { NavItem } from "./AppShell";
import { useJsonResource } from "@repo/ui/useResource";

interface TopBarProps {
  onMenuClick: () => void;
  user: User | null;
  navItems: NavItem[];
  unreadCount?: number;
}

/** Marking notifications read can outlast the access token, so refresh on a 401. */
const panelFetch: typeof fetch = (input, init) => fetchWithRefresh(String(input), init);

const noopSubscribe = () => () => {};
function useIsMac() {
  return useSyncExternalStore(
    noopSubscribe,
    () => /Mac|iPhone|iPad/.test(navigator.userAgent),
    () => true
  );
}

const iconButton =
  "relative inline-flex h-11 w-11 items-center justify-center rounded-lg border border-transparent text-text-muted transition-colors hover:border-border hover:bg-surface-inset hover:text-text md:h-9 md:w-9 auth-focus";

export function TopBar({ onMenuClick, user, navItems, unreadCount: initialUnreadCount }: TopBarProps) {
  const { theme, setTheme } = useTheme();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const isMac = useIsMac();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const notificationsHref = user?.role === "STUDENT" ? "/student/notifications" : "/teacher/notifications";
  const profileHref = user?.role === "STUDENT" ? "/student/profile" : "/teacher/profile";

  // The badge reads through the shared cache, keyed by endpoint. That gives
  // de-duplication for free: the TopBar stays mounted across every route
  // change, so it used to re-request the count each time the user object was
  // replaced by a session refresh, and again on every window focus.
  //
  // The effect it replaced depended on the whole `user` object, so any
  // identity change — including a refreshUser() that returned the same
  // person — re-ran it. Only the role actually selects an endpoint.
  const role = user?.role;
  const unreadUrl =
    initialUnreadCount !== undefined || !role
      ? null
      : role === "STUDENT"
        ? "/api/students/notifications/unread-count"
        : "/api/teachers/notifications/unread-count";

  const { data: unreadData, mutate: setUnreadData, refetch: refetchUnread } =
    useJsonResource<{ unreadCount?: number }>(unreadUrl, { staleMs: 15_000 });

  const [eventUnreadCount, setEventUnreadCount] = useState<number | undefined>();
  const unreadCount = eventUnreadCount ?? unreadData?.unreadCount ?? initialUnreadCount ?? 0;

  // The notifications page announces the count it just computed, so marking
  // something read updates the badge without another request.
  useEffect(() => {
    if (!unreadUrl) return;

    const handleNotificationsUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<{ unreadCount?: number }>;
      if (customEvent.detail && typeof customEvent.detail.unreadCount === "number") {
        setEventUnreadCount(customEvent.detail.unreadCount);
        setUnreadData({ unreadCount: customEvent.detail.unreadCount });
      } else {
        void refetchUnread();
      }
    };

    window.addEventListener("notifications-updated", handleNotificationsUpdated);
    return () => window.removeEventListener("notifications-updated", handleNotificationsUpdated);
  }, [unreadUrl, setUnreadData, refetchUnread]);

  const toggleTheme = () => {
    setTheme(theme === "light" ? "dark" : "light");
  };

  const ThemeIcon = theme === "light" ? Moon : Sun;
  const bell = (
    <>
      <Bell className="h-[17px] w-[17px]" strokeWidth={1.8} />
      {unreadCount > 0 && (
        <span className="absolute right-1.5 top-1.5 flex h-2 w-2 rounded-full bg-danger" aria-hidden="true">
          <span className="absolute inset-0 animate-ping rounded-full bg-danger opacity-60" />
        </span>
      )}
    </>
  );
  const initials =
    (user?.name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "U";

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between border-b border-border bg-surface/80 px-4 backdrop-blur-md md:px-6">
      <div className="flex items-center gap-3">
        <button className={`${iconButton} lg:hidden`} onClick={onMenuClick} aria-label="Open navigation menu">
          <Menu className="h-[18px] w-[18px]" />
        </button>

        {/* Search — opens the quick-jump palette */}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search"
          aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
          className="hidden h-9 w-56 items-center gap-2.5 rounded-lg border border-border bg-surface-inset pl-3 pr-2 text-left text-[13px] text-text-subtle transition-colors hover:border-border-strong md:flex lg:w-72 auth-focus"
        >
          <Search className="h-[15px] w-[15px] shrink-0" />
          <span className="flex-1 truncate">
            {user?.role === "TEACHER" ? "Search pages and students…" : "Search pages…"}
          </span>
          <kbd className="hidden shrink-0 items-center rounded border border-border bg-surface px-1.5 py-px text-[11px] font-medium text-text-subtle lg:inline-flex">
            {isMac ? "⌘K" : "Ctrl K"}
          </kbd>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => setPaletteOpen(true)} className={`${iconButton} md:hidden`} aria-label="Search">
          <Search className="h-[17px] w-[17px]" strokeWidth={1.8} />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          className={iconButton}
          aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
        >
          <ThemeIcon className="h-[17px] w-[17px]" strokeWidth={1.8} />
        </button>

        <PreferencesMenu />

        {/* Students get the notifications panel over the current page; teachers keep their page. */}
        {user?.role === "STUDENT" ? (
          <button
            type="button"
            onClick={() => setNotificationsOpen(true)}
            className={iconButton}
            aria-haspopup="dialog"
            aria-expanded={notificationsOpen}
            aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
          >
            {bell}
          </button>
        ) : (
          <Link
            href={notificationsHref}
            className={iconButton}
            aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
          >
            {bell}
          </Link>
        )}
        {user?.role === "STUDENT" && (
          <NotificationsPanel open={notificationsOpen} onClose={() => setNotificationsOpen(false)} fetchImpl={panelFetch} />
        )}

        <div className="mx-1 hidden h-7 w-px bg-border md:block" aria-hidden="true" />

        <Link
          href={profileHref}
          className="flex min-h-11 items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-surface-inset md:ml-1 md:min-h-0 auth-focus"
          aria-label="Your profile"
        >
          <span className="hidden text-right md:block">
            <span className="block text-[12px] font-semibold leading-tight text-text">{user?.name || "User"}</span>
            <span className="block text-[11px] leading-tight text-text-subtle">
              {user?.role === "TEACHER" ? "Teacher" : "Student"}
            </span>
          </span>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-action/15 text-[11px] font-bold text-text">
            {initials}
          </span>
        </Link>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        navItems={navItems}
        canSearchStudents={user?.role === "TEACHER"}
      />
    </header>
  );
}
