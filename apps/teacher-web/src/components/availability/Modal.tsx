"use client";

import React, { useEffect, useId, useRef } from "react";

/**
 * A small accessible modal: Escape closes, focus moves in and returns to the
 * trigger, and the page behind does not scroll. A bottom sheet on phones.
 */
export function Modal({
  open,
  title,
  eyebrow,
  onClose,
  busy = false,
  footer,
  children,
  wide = false,
}: {
  open: boolean;
  title: string;
  eyebrow?: string;
  onClose: () => void;
  busy?: boolean;
  footer: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, busy, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={() => !busy && onClose()} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-lg outline-none sm:rounded-xl sm:border sm:border-border ${
          wide ? "sm:max-w-[520px]" : "sm:max-w-[460px]"
        }`}
      >
        <header className="border-b border-border px-5 pb-4 pt-5 sm:px-6">
          {eyebrow && <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-subtle">{eyebrow}</p>}
          <h2 id={titleId} className="mt-1 text-[20px] font-bold tracking-[-0.02em] text-text">
            {title}
          </h2>
        </header>
        <div className="overflow-y-auto px-5 py-5 text-[13px] sm:px-6">{children}</div>
        <footer className="flex flex-col-reverse gap-2 border-t border-border px-5 py-4 sm:flex-row sm:justify-end sm:px-6">{footer}</footer>
      </div>
    </div>
  );
}
