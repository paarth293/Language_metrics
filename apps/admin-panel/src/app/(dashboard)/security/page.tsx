import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { formatDateTime } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function SecurityPage() {
  await requirePagePermission("admin-users:manage");
  const [events, attempts] = await Promise.all([
    db.securityEvent.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    db.loginAttempt.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    db.adminUser.findMany({ orderBy: { createdAt: "desc" } }),
  ]);

  const cardStyle = { background: "var(--lm-surface)", border: "1px solid var(--border-strong)" };
  const sevColors: Record<string, string> = {
    INFO: "var(--text-subtle)",
    WARN: "var(--brand-gold-text)",
    CRITICAL: "var(--danger)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex justify-between items-center">
        <div>
          <h1 style={{ color: "var(--text)" }} className="text-2xl font-bold tracking-tight">Platform Security & Monitoring</h1>
          <p style={{ color: "var(--text-muted)" }} className="text-[13px] mt-1">Login history, IP logs, failed attempts, and suspicious activity.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div style={cardStyle} className="rounded-xl p-6">
          <h2 style={{ color: "var(--text)" }} className="text-[16px] font-bold mb-4">Security Events</h2>
          <div className="space-y-3 max-h-[400px] overflow-y-auto">
            {events.map((e) => (
              <div key={e.id} className="flex items-start justify-between border-b border-[var(--border)] pb-2">
                <div>
                  <p style={{ color: "var(--text)" }} className="text-[13px] font-medium">{e.type}</p>
                  <p style={{ color: "var(--text-muted)" }} className="text-[12px]">{e.details}</p>
                </div>
                <div className="flex flex-col items-end">
                  <span style={{ color: sevColors[e.severity] ?? "var(--text-muted)" }} className="px-2 py-0.5 rounded text-[11px] font-bold uppercase">{e.severity}</span>
                  <span style={{ color: "var(--text-subtle)" }} className="text-[11px]">{formatDateTime(e.createdAt)}</span>
                </div>
              </div>
            ))}
            {events.length === 0 && <p style={{ color: "var(--text-muted)" }} className="text-[13px]">No security events recorded.</p>}
          </div>
        </div>

        <div style={cardStyle} className="rounded-xl p-6">
          <h2 style={{ color: "var(--text)" }} className="text-[16px] font-bold mb-4">Recent Login Attempts</h2>
          <div className="space-y-3 max-h-[400px] overflow-y-auto">
            {attempts.map((a) => (
              <div key={a.id} className="flex items-start justify-between border-b border-[var(--border)] pb-2">
                <div>
                  <p style={{ color: "var(--text)" }} className="text-[13px] font-medium">{a.email}</p>
                  <p style={{ color: "var(--text-muted)" }} className="text-[12px]">IP: {a.ip ?? "unknown"}</p>
                </div>
                <div className="flex flex-col items-end">
                  <span style={{ color: a.result === "SUCCESS" ? "var(--success)" : a.result === "FAILED" ? "var(--danger)" : "var(--brand-gold-text)" }} className="px-2 py-0.5 rounded text-[11px] font-bold uppercase">{a.result}</span>
                  <span style={{ color: "var(--text-subtle)" }} className="text-[11px]">{formatDateTime(a.createdAt)}</span>
                </div>
              </div>
            ))}
            {attempts.length === 0 && <p style={{ color: "var(--text-muted)" }} className="text-[13px]">No login attempts recorded.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
