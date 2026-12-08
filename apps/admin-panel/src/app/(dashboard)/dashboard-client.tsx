"use client";

import { useEffect, useState } from "react";
import { Sidebar } from "@/components/layout/sidebar";
import { TopNav } from "@/components/layout/top-nav";
import type { SessionUser } from "@/lib/rbac";
import { refreshAdminSession } from "@/lib/fetch-with-refresh";

const KEEPALIVE_INTERVAL_MS = 10 * 60 * 1000; // Refresh 15m access token every 10m while active

interface DashboardClientProps {
  admin: SessionUser;
  children: React.ReactNode;
}

export function DashboardClient({ admin, children }: DashboardClientProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    let lastRefresh = Date.now();
    let cancelled = false;

    const tick = async () => {
      if (cancelled || document.visibilityState === "hidden") return;
      if (Date.now() - lastRefresh < KEEPALIVE_INTERVAL_MS) return;
      const outcome = await refreshAdminSession();
      if (!cancelled && outcome === "ok") {
        lastRefresh = Date.now();
      }
    };

    const interval = setInterval(() => void tick(), 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Escape closes the mobile drawer.
  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  return (
    <div className="lm-shell flex h-screen w-full overflow-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-[var(--brand-navy)] focus:px-4 focus:py-2 focus:text-[13px] focus:font-semibold focus:text-[var(--on-brand-navy)]"
      >
        Skip to main content
      </a>
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-[var(--brand-navy)]/50 backdrop-blur-sm lg:hidden"
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar admin={admin} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopNav admin={admin} onMenuClick={() => setSidebarOpen(true)} menuOpen={sidebarOpen} />
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--bg)] focus:outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
