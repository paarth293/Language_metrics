"use client";

import { formatInZone, viewerTimeZone, zoneOffsetLabel } from "@repo/localization";
import React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "./Modal";
import type { ConflictView } from "./availability-model";

/** In the teacher's chosen zone, with the offset so it cannot be misread. */
const when = (iso: string) =>
  `${formatInZone(iso, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }, [])} (${zoneOffsetLabel(viewerTimeZone(), iso)})`;

/**
 * Shown when a change would leave booked classes outside the teacher's hours.
 * Nothing has been saved yet. "Save anyway" keeps every class booked: the
 * teacher then moves or cancels each one on purpose, so no student is ever
 * dropped by a schedule edit.
 */
export function ConflictDialog({
  conflicts,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  conflicts: ConflictView[] | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={!!conflicts}
      eyebrow="Booked classes affected"
      title={conflicts?.length === 1 ? "1 class is outside these hours" : `${conflicts?.length ?? 0} classes are outside these hours`}
      onClose={onCancel}
      busy={busy}
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={busy}>
            Go back without saving
          </Button>
          <Button type="button" size="sm" onClick={onConfirm} disabled={busy}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Keep the classes and save
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-3 rounded-lg border border-gold/40 bg-gold/10 px-3.5 py-3 text-text">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
        <p className="leading-relaxed">
          These classes are already booked. Saving will <strong>not</strong> cancel or move them: they stay on your schedule, and
          students can no longer book new times outside your new hours. Cancel or move each one yourself if you can&apos;t teach it.
        </p>
      </div>
      <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
        {conflicts?.map((c) => (
          <li key={c.sessionId} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <span className="min-w-0 truncate font-semibold text-text">{c.studentName}</span>
            <span className="shrink-0 tabular-nums text-text-muted">{when(c.startAt)}</span>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-[12px] font-medium text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}
