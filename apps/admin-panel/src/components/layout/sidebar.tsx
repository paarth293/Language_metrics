"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, X } from "lucide-react";
import clsx from "clsx";
import type { SessionUser } from "@/lib/rbac";
import { visibleModules, isPathActive } from "./navigation";

interface SidebarProps {
  admin: SessionUser;
  isOpen: boolean;
  onClose: () => void;
}

function initialsOf(name: string): string {
  return name.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "A";
}

export function Sidebar({ admin, isOpen, onClose }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const modules = visibleModules(admin);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const prefetched = useRef(new Set<string>());

  // Every sidebar link is dynamic and its layout re-checks the admin session, so
  // viewport prefetching fired ~16 server renders on every page load. Prefetch only
  // the link the admin is actually about to use (hover, keyboard focus, touch).
  const prefetchOnIntent = (href: string) => {
    if (prefetched.current.has(href)) return;
    prefetched.current.add(href);
    router.prefetch(href);
  };

  // Move focus into the drawer when it opens. The closed drawer is visibility:hidden and
  // only becomes focusable once its transition has started, so retry for a few frames.
  useEffect(() => {
    if (!isOpen) return;
    let frame = 0;
    let attempts = 0;
    const focusClose = () => {
      const button = closeButtonRef.current;
      button?.focus();
      if (button && document.activeElement !== button && attempts++ < 10) {
        frame = requestAnimationFrame(focusClose);
      }
    };
    frame = requestAnimationFrame(focusClose);
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  return (
    <aside
      id="admin-sidebar"
      aria-label="Admin sidebar"
      className={clsx(
        "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-[var(--border-strong)] bg-[var(--surface)] shadow-[var(--shadow-lg)] transition-[transform,visibility] duration-300 ease-in-out lg:static lg:translate-x-0 lg:shadow-none",
        // Closed drawer is also hidden from focus order and assistive tech below lg.
        isOpen ? "translate-x-0" : "-translate-x-full max-lg:invisible"
      )}
    >
      {/* Logo */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border)] px-5">
        <Link href="/" onClick={onClose} aria-label="Language Metrics admin — home" className="flex items-center gap-2.5 rounded-lg">
          <span className="relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-lg bg-[#f8f4ea] ring-1 ring-[var(--border-strong)]">
            <Image
              src="/brand/logo-full.png"
              alt=""
              fill
              sizes="36px"
              className="object-cover"
              style={{ objectPosition: "50% 5%", transform: "scale(1.22)" }}
              priority
              draggable={false}
            />
          </span>
          <div>
            <p className="text-[13px] font-bold leading-tight text-[var(--text)]">Language Metrics</p>
            <p className="text-[11px] leading-tight text-[var(--text-muted)]">Admin portal</p>
          </div>
        </Link>

        {/* Mobile close */}
        <button
          ref={closeButtonRef}
          type="button"
          className="lm-icon-button h-10 w-10 lg:hidden"
          onClick={onClose}
          aria-label="Close navigation"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      {/* Navigation */}
      <nav aria-label="Admin navigation" className="flex-1 overflow-y-auto overscroll-contain py-1">
        {modules.map((module, i) => (
          <div key={module.key} className={clsx("px-3 pb-1", i > 0 && "mt-1 border-t border-[var(--border)]")}>
            <p className="px-2 pb-1 pt-3 text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-muted)]">
              {module.label}
            </p>

            <ul className="space-y-0.5">
              {module.contextLinks.map((link) => {
                const LinkIcon = link.icon;
                const active = isPathActive(pathname, link.href);
                return (
                  <li key={`${link.href}-${link.label}`}>
                    <Link
                      href={link.href}
                      prefetch={false}
                      onMouseEnter={() => prefetchOnIntent(link.href)}
                      onFocus={() => prefetchOnIntent(link.href)}
                      onTouchStart={() => prefetchOnIntent(link.href)}
                      onClick={onClose}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "relative flex min-h-11 items-center gap-3 rounded-lg px-2.5 text-[13px] transition-colors duration-150 lg:min-h-9",
                        active
                          ? "bg-[var(--lm-teal-soft)] font-bold text-[var(--text)] ring-1 ring-inset ring-[var(--brand-gold-pale)]"
                          : "font-medium text-[var(--text-muted)] hover:bg-[var(--surface-inset)] hover:text-[var(--text)]"
                      )}
                    >
                      {active && (
                        <span aria-hidden="true" className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--brand-gold-text)]" />
                      )}
                      <LinkIcon
                        size={17}
                        strokeWidth={active ? 2.2 : 1.8}
                        aria-hidden="true"
                        className={clsx("shrink-0", active && "text-[var(--brand-gold-text)]")}
                      />
                      <span className="min-w-0 flex-1 truncate">{link.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer / User */}
      <div className="shrink-0 border-t border-[var(--border)] p-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--lm-teal-soft)] text-[12px] font-bold text-[var(--text)] ring-1 ring-[var(--brand-gold-pale)]" aria-hidden="true">
            {initialsOf(admin.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-[var(--text)]">{admin.name}</p>
            <p className="truncate text-[12px] text-[var(--text-muted)]" title={admin.email}>{admin.email}</p>
          </div>
          <button
            type="button"
            title="Sign out"
            aria-label="Sign out"
            className="lm-icon-button h-10 w-10 hover:!bg-[var(--danger-soft)] hover:!text-[var(--danger)]"
            onClick={async () => {
              const { logoutAction } = await import("@/app/login/actions");
              await logoutAction();
            }}
          >
            <LogOut size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
