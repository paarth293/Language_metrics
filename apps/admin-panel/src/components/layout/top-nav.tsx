"use client";

import Link from "next/link";
import { Bell, LogOut, Menu, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import type { SessionUser } from "@/lib/rbac";

const emptySubscribe = () => () => undefined;

interface TopNavProps {
  admin: SessionUser;
  onMenuClick: () => void;
  menuOpen?: boolean;
}

/** "SUPER_ADMIN" → "Super admin". */
function roleLabel(roleKey: string | null | undefined): string {
  if (!roleKey) return "Admin";
  const text = roleKey.toLowerCase().replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function TopNav({ admin, onMenuClick, menuOpen = false }: TopNavProps) {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  const initials = admin.name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "A";

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-strong)] bg-[var(--surface)] px-4 md:px-6">
      {/* Left: menu button (drawer navigation below 1024px) */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="lm-icon-button h-10 w-10 lg:hidden"
          onClick={onMenuClick}
          aria-label="Open navigation"
          aria-expanded={menuOpen}
          aria-controls="admin-sidebar"
        >
          <Menu size={20} aria-hidden="true" />
        </button>
        <p className="text-[13px] font-semibold text-[var(--text)] lg:hidden">Language Metrics</p>
      </div>

      {/* Right: theme, notifications, user */}
      <div className="flex items-center gap-1.5">
        {mounted ? (
          <button
            type="button"
            className="lm-icon-button h-10 w-10"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark"
              ? <Sun size={18} strokeWidth={1.8} aria-hidden="true" />
              : <Moon size={18} strokeWidth={1.8} aria-hidden="true" />}
          </button>
        ) : (
          <span className="lm-icon-button h-10 w-10" aria-hidden="true">
            <Moon size={18} strokeWidth={1.8} />
          </span>
        )}

        <Link href="/notifications" prefetch={false} className="lm-icon-button h-10 w-10" aria-label="Notifications">
          <Bell size={18} strokeWidth={1.8} aria-hidden="true" />
        </Link>

        <div className="mx-1 hidden h-7 w-px bg-[var(--border-strong)] md:block" aria-hidden="true" />

        <div className="flex items-center gap-2.5 md:ml-1">
          <div className="hidden text-right md:block">
            <p className="text-[13px] font-semibold leading-tight text-[var(--text)]">{admin.name}</p>
            <p className="text-[12px] leading-tight text-[var(--text-muted)]">{roleLabel(admin.roleKey)}</p>
          </div>
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--lm-teal-soft)] text-[12px] font-bold text-[var(--text)] ring-1 ring-[var(--brand-gold-pale)]"
            aria-hidden="true"
          >
            {initials}
          </span>
          <button
            type="button"
            title="Sign out"
            aria-label="Sign out"
            className="lm-icon-button hidden h-10 w-10 md:flex hover:!bg-[var(--danger-soft)] hover:!text-[var(--danger)]"
            onClick={async () => {
              const { logoutAction } = await import("@/app/login/actions");
              await logoutAction();
            }}
          >
            <LogOut size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
