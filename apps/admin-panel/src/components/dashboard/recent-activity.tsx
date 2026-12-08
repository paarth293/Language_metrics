import { Activity, ArrowUpRight, Database, Inbox } from "lucide-react";

export interface ActivityItem {
  id: string;
  title: string;
  detail: string;
  category: string;
  tone: "teal" | "blue" | "amber";
}

const TONE = {
  teal: "bg-[var(--lm-teal-soft)] text-[var(--brand-gold-text)]",
  amber: "bg-[var(--warning-soft)] text-[var(--warning)]",
  blue: "bg-[var(--info-soft)] text-[var(--info)]",
} as const;

/** A readable summary of current platform counts — not an event log (see Audit logs for that). */
export function RecentActivity({ items }: { items: ActivityItem[] }) {
  return (
    <section className="lm-panel p-6" aria-labelledby="recent-activity-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="lm-kicker">Snapshot</p>
          <h2 id="recent-activity-title" className="mt-2 text-[16px] font-bold tracking-[-0.02em] text-[var(--text)]">Current platform counts</h2>
          <p className="lm-body-copy mt-1">Live totals from the platform database.</p>
        </div>
        <a href="/audit-logs" className="hidden min-h-9 items-center gap-1 text-[12px] font-bold text-[var(--brand-gold-text)] hover:underline sm:flex">
          Open audit log <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>

      <div className="mt-5 divide-y divide-[var(--border)]">
        {items.length ? items.map((item) => (
          <div key={item.id} className="flex items-center gap-3 py-3.5 first:pt-0 last:pb-0">
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TONE[item.tone]}`}>
              {item.tone === "teal" ? <Activity size={15} aria-hidden="true" /> : item.tone === "amber" ? <Inbox size={15} aria-hidden="true" /> : <Database size={15} aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-[var(--text)]">{item.title}</p>
              <p className="mt-1 truncate text-[12px] text-[var(--text-muted)]">{item.detail}</p>
            </div>
            <span className="lm-status lm-status--neutral hidden sm:inline-flex">{item.category}</span>
          </div>
        )) : (
          <div className="flex min-h-[150px] flex-col items-center justify-center text-center">
            <span className="lm-empty-icon"><Activity size={18} aria-hidden="true" /></span>
            <p className="mt-3 text-[13px] font-semibold text-[var(--text)]">Nothing to show yet</p>
            <p className="mt-1 max-w-[260px] text-[12px] leading-5 text-[var(--text-muted)]">Counts will appear here as soon as the platform has data.</p>
          </div>
        )}
      </div>
    </section>
  );
}
