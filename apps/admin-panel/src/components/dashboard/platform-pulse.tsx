import { AlertTriangle, CheckCircle2 } from "lucide-react";

interface PlatformPulseProps {
  /** Result of a live database round-trip made while rendering this page. */
  databaseConnected: boolean;
  /** Whether any successful payment falls inside the trend window. */
  hasRevenue: boolean;
}

/** Top-of-page status strip. Everything shown here is derived from a real check, not a constant. */
export function PlatformPulse({ databaseConnected, hasRevenue }: PlatformPulseProps) {
  const ok = databaseConnected;
  return (
    <section
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5 ${ok ? "lm-tone-success" : "lm-tone-danger"}`}
      aria-label="Platform status"
      role="status"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface)]">
          {ok ? <CheckCircle2 size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
        </span>
        <div>
          <p className="text-[13px] font-bold">
            {ok ? "Database connected" : "Database unreachable"}
          </p>
          <p className="mt-0.5 text-[12px] text-[var(--text)]">
            {ok
              ? hasRevenue
                ? "Live figures below are read directly from the platform database."
                : "Live figures below are read directly from the platform database. No successful payments in the last 10 days."
              : "Figures below may be missing or out of date until the connection recovers."}
          </p>
        </div>
      </div>
    </section>
  );
}
