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

  return (
    <div className="lm-shell flex h-screen w-full overflow-hidden">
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
        <TopNav admin={admin} onMenuClick={() => setSidebarOpen(true)} />
        <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--bg)]">
          {children}
        </main>
      </div>
    </div>
  );
}
