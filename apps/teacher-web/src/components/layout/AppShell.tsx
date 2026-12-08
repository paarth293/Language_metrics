"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { Sidebar, isNavActive } from "./Sidebar";
import { TopBar } from "./TopBar";
import { useAuth } from "@/lib/auth-client";
import { dashboardPathFor, loginPathForRole } from "@/lib/auth-routes";
import { isSignOutIntentional } from "@/lib/sign-out-intent";
import type { Role } from "@/types";

const DateOfBirthPrompt = dynamic(
  () => import("@/components/auth/DateOfBirthPrompt").then((m) => m.DateOfBirthPrompt),
  { ssr: false }
);

export interface NavItem {
  label: string;
  href: string;
  icon: React.ElementType;
  section?: string;
}

interface AppShellProps {
  children: React.ReactNode;
  navItems: NavItem[];
  /**
   * The role this section is for (e.g. "TEACHER" for everything under
   * app/teacher/*). An unauthenticated visitor is redirected to /login, and
   * a signed-in user with a different role is redirected to their own
   * dashboard — mirroring the guard already used by app/admin/dashboard/page.tsx.
   */
  requiredRole: Role;
}

export function AppShell({ children, navItems, requiredRole }: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user, isLoading, authError, refreshUser } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const current = navItems.find((item) => isNavActive(pathname, item.href));
  // Whether this shell ever held a signed-in user: a user who disappears was
  // signed out mid-session, which the login page explains.
  const hadUser = useRef(false);
  // A teacher who signed up with Google but never finished onboarding has an
  // empty profile and no documents for review. /api/auth/me reports this from
  // the database; only teachers still awaiting review are held here, so an
  // approved teacher is never sent back through onboarding.
  const needsOnboarding =
    user?.role === "TEACHER" && user.onboardingComplete === false && user.profile?.status === "PENDING";

  useEffect(() => {
    if (isLoading || authError) return;
    if (user) hadUser.current = true;
    if (!user) {
      // A deliberate sign-out is routed by logout() itself; redirecting here too
      // would show "Your session expired" for something the person just did.
      if (isSignOutIntentional()) return;
      const params = new URLSearchParams({ next: `${window.location.pathname}${window.location.search}` });
      if (hadUser.current) params.set("reason", "session_expired");
      router.replace(`${loginPathForRole(requiredRole)}?${params.toString()}`);
    } else if (user.role !== requiredRole) {
      router.replace(dashboardPathFor(user.role));
    } else if (needsOnboarding) {
      router.replace("/onboarding");
    }
  }, [user, isLoading, authError, requiredRole, needsOnboarding, router]);

  if (!isLoading && authError && !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-bg px-4">
        <div className="max-w-sm w-full rounded-2xl border border-border bg-surface p-6 text-center space-y-4">
          <p className="text-sm font-medium text-text">{authError}</p>
          <button
            type="button"
            onClick={() => void refreshUser()}
            className="px-5 py-2.5 rounded-xl bg-navy text-white text-sm font-semibold hover:bg-navy-2 transition-colors"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  // If auth has resolved and user is unauthenticated or has the wrong role, redirect
  if (!isLoading && (!user || user.role !== requiredRole || needsOnboarding)) {
    return (
      <div className="flex h-screen items-center justify-center bg-bg">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-gold border-t-transparent" />
          <span className="text-sm text-text-muted font-medium">
            {!user
              ? "Redirecting to login..."
              : user.role !== requiredRole
                ? "Redirecting to your dashboard..."
                : "Finishing your account setup..."}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell flex h-screen overflow-hidden bg-bg text-text transition-colors duration-200">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-navy/50 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <Sidebar navItems={navItems} user={user} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        <TopBar onMenuClick={() => setSidebarOpen(true)} user={user} navItems={navItems} />

        <main className="flex-1 overflow-y-auto overflow-x-hidden bg-bg">
          <div className="mx-auto max-w-[1230px] px-4 pb-6 pt-4 md:px-6">
            {current && (
              <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-2 text-[11px] font-medium text-text-subtle">
                <span>{current.section ?? "Home"}</span>
                <span aria-hidden="true">/</span>
                <span className="text-text-muted">{current.label}</span>
              </nav>
            )}
            {user?.needsDateOfBirth ? (
              <DateOfBirthPrompt role={user.role} onSaved={refreshUser} />
            ) : (
              children
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
