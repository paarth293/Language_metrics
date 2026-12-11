"use client";

import React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { LocaleProvider, ZoneBoundary } from "@repo/ui/locale";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import {
  LayoutDashboard,
  Calendar,
  CalendarClock,
  Users,
  Wallet,
  User,
  Bell,
  BookOpen,
  MessageCircle,
} from "lucide-react";

const teacherNavItems = [
  { label: "Dashboard", href: "/teacher/dashboard", icon: LayoutDashboard, section: "Teaching" },
  { label: "Schedule", href: "/teacher/schedule", icon: Calendar, section: "Teaching" },
  { label: "Availability", href: "/teacher/availability", icon: CalendarClock, section: "Teaching" },
  { label: "Sessions", href: "/teacher/sessions", icon: BookOpen, section: "Teaching" },
  { label: "Students", href: "/teacher/students", icon: Users, section: "Teaching" },
  { label: "Chat", href: "/teacher/chat", icon: MessageCircle, section: "Teaching" },
  { label: "Earnings", href: "/teacher/earnings", icon: Wallet, section: "Money" },
  { label: "Profile", href: "/teacher/profile", icon: User, section: "Account" },
  { label: "Notifications", href: "/teacher/notifications", icon: Bell, section: "Account" },
];

/** Writes can outlast the 15-minute access token, so refresh on a 401. */
const preferencesFetch: typeof fetch = (input, init) => fetchWithRefresh(String(input), init);

export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  return (
    <LocaleProvider endpoint="/api/teachers/preferences" fetchImpl={preferencesFetch}>
      <AppShell navItems={teacherNavItems} requiredRole="TEACHER">
        <ZoneBoundary>{children}</ZoneBoundary>
      </AppShell>
    </LocaleProvider>
  );
}


