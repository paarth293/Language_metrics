import { CheckCircle2, CircleAlert, CircleDashed } from "lucide-react";

export interface HealthMetric {
  label: string;
  /** Short status word shown next to the label, e.g. "Ready" or "Failing". */
  value: string;
  state: "ok" | "fail" | "idle";
}

const STATE = {
  ok: { chip: "lm-status--success", Icon: CheckCircle2 },
  fail: { chip: "lm-status--danger", Icon: CircleAlert },
  idle: { chip: "lm-status--neutral", Icon: CircleDashed },
} as const;

export function SystemHealth({ metrics }: { metrics: HealthMetric[] }) {
  const failing = metrics.some((metric) => metric.state === "fail");
  return (
    <section className="lm-panel p-6" aria-labelledby="system-health-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="lm-kicker">System health</p>
          <h2 id="system-health-title" className="mt-2 text-[16px] font-bold tracking-[-0.02em] text-[var(--text)]">
            {failing ? "Needs attention" : "Operational"}
          </h2>
          <p className="lm-body-copy mt-1">Checks run when this page loads.</p>
        </div>
        <span className={`lm-status ${failing ? "lm-status--danger" : "lm-status--success"}`}>{failing ? "Degraded" : "Healthy"}</span>
      </div>

      <ul className="mt-6 divide-y divide-[var(--border)]">
        {metrics.map((metric) => {
          const { chip, Icon } = STATE[metric.state];
          return (
            <li key={metric.label} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <span className="text-[13px] text-[var(--text)]">{metric.label}</span>
              <span className={`lm-status ${chip}`}>
                <Icon size={12} aria-hidden="true" />
                {metric.value}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
