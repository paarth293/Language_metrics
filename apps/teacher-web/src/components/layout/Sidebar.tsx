"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, LogOut, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { NavItem } from "./AppShell";
import { useAuth } from "@/lib/auth-client";
import { Logo } from "@/components/ui/Logo";
import type { User } from "@/types";

interface SidebarProps {
  navItems: NavItem[];
  user: User | null;
  isOpen: boolean;
  onClose: () => void;
}

export function isNavActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/");
}

const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "U";

export function Sidebar({ navItems, user, isOpen, onClose }: SidebarProps) {
  const pathname = usePathname();
  const { logout } = useAuth();
  const asideRef = useRef<HTMLElement>(null);

  // While the drawer is open on a small screen, focus moves into it and Tab
  // cycles within it, so keyboard users cannot wander onto the covered page.
  // Focus moves on the next frame: the drawer is still visibility:hidden in the
  // frame it opens (its visibility transitions with the slide), and an element
  // that is not yet visible cannot take focus. The Tab handler sits on the
  // document so it also catches focus that started outside the drawer.
  useEffect(() => {
    const el = asideRef.current;
    if (!isOpen || !el || !window.matchMedia("(max-width: 1023px)").matches) return;
    const focusable = () => Array.from(el.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
    // Measured in Chromium: a single frame is not enough, because the style
    // recalculation that starts the visibility transition happens after the
    // first animation-frame callback. Retry a few frames until focus lands.
    let frame = 0;
    let attempts = 0;
    const moveFocus = () => {
      const nodes = focusable();
      (nodes.find((node) => node.dataset.drawerClose === "true") ?? nodes[0])?.focus();
      if (!el.contains(document.activeElement) && ++attempts < 10) frame = requestAnimationFrame(moveFocus);
    };
    frame = requestAnimationFrame(moveFocus);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const nodes = focusable();
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first || !last) return;
      const current = document.activeElement;
      if (!current || !el.contains(current)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  // Group in first-seen order, like the admin panel's module groups.
  const sections: Array<{ name: string; items: NavItem[] }> = [];
  for (const item of navItems) {
    const name = item.section ?? "General";
    const existing = sections.find((s) => s.name === name);
    if (existing) existing.items.push(item);
    else sections.push({ name, items: [item] });
  }

  return (
    <aside
      ref={asideRef}
      className={cn(
        // Closed on a small screen the drawer is also invisible, so its links
        // leave the tab order and the accessibility tree, not just the viewport.
        "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-border-strong bg-surface transition-[transform,visibility] duration-300 ease-in-out lg:static lg:translate-x-0 lg:visible",
        isOpen ? "translate-x-0 visible shadow-level-2" : "-translate-x-full invisible"
      )}
    >
      {/* Brand */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-5">
        <Link href="/" className="flex items-center gap-2.5" aria-label="Language Metrics — home">
          <Logo variant="mark" size={34} />
          <span>
            <span className="block text-[13px] font-bold leading-tight text-text">Language Metrics</span>
            <span className="block text-[12px] leading-tight text-text-subtle">
              {user ? (user.role === "TEACHER" ? "Teacher" : "Student") : "Teacher"}
            </span>
          </span>
        </Link>
        <button
          type="button"
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-surface-inset hover:text-text lg:hidden auth-focus"
          onClick={onClose}
          data-drawer-close="true"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto py-2 hide-scrollbar">
        {sections.map((section, i) => (
          <div key={section.name} className={cn("px-3", i > 0 && "mt-1 border-t border-border pt-1")}>
            <p className="mb-1 px-2 pt-2 text-[11px] font-bold uppercase tracking-[0.14em] text-text-subtle">
              {section.name}
            </p>
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = isNavActive(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onClose}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex min-h-11 items-center gap-3 rounded-lg px-2.5 text-[14px] transition-colors duration-150 auth-focus lg:min-h-10",
                        active
                          ? "bg-brand-subtle font-semibold text-text ring-1 ring-inset ring-brand/25"
                          : "font-medium text-text-muted hover:bg-surface-inset hover:text-text"
                      )}
                    >
                      {active && (
                        <span className="absolute -left-3 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-brand" aria-hidden />
                      )}
                      <item.icon className={cn("h-[18px] w-[18px] shrink-0", active && "text-brand")} strokeWidth={active ? 2 : 1.8} />
                      <span className="flex-1 truncate">{item.label}</span>
                      {active && <ChevronRight className="h-3.5 w-3.5 text-brand opacity-70" aria-hidden />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Signed-in user */}
      <div className="shrink-0 border-t border-border p-3">
        {user ? (
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-action/15 text-[11px] font-bold text-text">
              {initialsOf(user.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold text-text">{user.name}</p>
              <p className="truncate text-[12px] text-text-subtle">{user.email}</p>
            </div>
            <button
              type="button"
              title="Sign out"
              aria-label="Sign out"
              onClick={() => void logout()}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-alert/10 lg:h-8 lg:w-8 hover:text-alert auth-focus"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 animate-pulse items-center justify-center rounded-full bg-action/10" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="h-3 w-20 animate-pulse rounded bg-surface-inset" />
              <div className="h-2.5 w-28 animate-pulse rounded bg-surface-inset" />
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-text-subtle">
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
            © {new Date().getFullYear()} Language Metrics
          </span>
          {user && user.role !== "TEACHER" && (
            <span className="flex gap-3">
              <Link href="/student/terms" onClick={onClose} className="rounded hover:text-text hover:underline auth-focus">Terms</Link>
              <Link href="/student/privacy" onClick={onClose} className="rounded hover:text-text hover:underline auth-focus">Privacy</Link>
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}
