"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * A modal built on the native <dialog>: focus is trapped, Escape closes it, the
 * page behind is inert, and it is announced with its title. Closing while a
 * request is in flight is blocked so a payout is never abandoned half-submitted.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  busy = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-[var(--border-strong)] bg-[var(--lm-surface)] p-0 text-[var(--text)] shadow-2xl backdrop:bg-black/50"
    >
      {open ? (
        <div className="p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
              {description ? <p id={descId} className="mt-1 text-[13px] leading-5 text-[var(--text-muted)]">{description}</p> : null}
            </div>
            <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-inset)] disabled:opacity-40">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
