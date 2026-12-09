import { db } from "@repo/database";
import { requireAdmin } from "@/lib/guards";
import Link from "next/link";
import { CheckCircle } from "lucide-react";
import { formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function PayoutsPage(props: { searchParams: Promise<{ filter?: string }> }) {
  await requireAdmin();

  const searchParams = await props.searchParams;
  const filter = searchParams.filter || "pending";
  
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let statusFilter: any = "PENDING";
  if (filter === "paid") statusFilter = "PAID";
  else if (filter === "failed") statusFilter = "FAILED";

  const payouts = await db.payout.findMany({
    where: filter === "all" ? {} : { status: statusFilter },
    include: {
      teacher: true,
    },
    orderBy: { createdAt: 'desc' }
  });

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  const activeTabStyle = "border-b-2 border-[var(--brand-gold)] text-[var(--brand-gold-text)] font-medium";
  const inactiveTabStyle = "text-[var(--text-muted)] hover:text-[var(--text-muted)] transition-colors";

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Teacher Payouts</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text)" }} className="font-semibold">Dashboard</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>Payouts</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b" style={{ borderColor: "var(--border-strong)" }}>
        <div className="flex gap-6 text-sm overflow-x-auto">
          <Link href="/payouts?filter=all" className={`pb-3 px-1 whitespace-nowrap ${filter === 'all' ? activeTabStyle : inactiveTabStyle}`}>All Payouts</Link>
          <Link href="/payouts?filter=pending" className={`pb-3 px-1 whitespace-nowrap ${filter === 'pending' ? activeTabStyle : inactiveTabStyle}`}>Pending</Link>
          <Link href="/payouts?filter=paid" className={`pb-3 px-1 whitespace-nowrap ${filter === 'paid' ? activeTabStyle : inactiveTabStyle}`}>Paid</Link>
          <Link href="/payouts?filter=failed" className={`pb-3 px-1 whitespace-nowrap ${filter === 'failed' ? activeTabStyle : inactiveTabStyle}`}>Failed</Link>
        </div>
      </div>

      <div style={cardStyle} className="rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ background: "var(--surface-inset)", borderBottom: "1px solid var(--border-strong)" }}>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Payout ID</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Teacher</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Amount</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Status</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Generated On</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((payout) => (
                <tr key={payout.id} style={{ borderBottom: "1px solid var(--border)" }} className="hover:bg-[var(--surface-inset)] transition-colors">
                  <td className="py-3.5 px-5 text-[13px] text-[var(--text-muted)] font-mono">
                    {payout.id.split('-')[0].toUpperCase()}
                  </td>
                  <td className="py-3.5 px-5">
                    <p className="text-[13px] font-medium text-[var(--text)]">{payout.teacher.name}</p>
                  </td>
                  <td className="py-3.5 px-5 text-[13px] text-[var(--text)]">{/* Payout.amount is whole rupees; formatInr takes paise. */}{formatInr(payout.amount * 100)}</td>
                  <td className="py-3.5 px-5">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                      payout.status === 'PAID' ? 'lm-tone-success' :
                      payout.status === 'FAILED' ? 'lm-tone-danger' :
                      'lm-tone-warning'
                    }`}>
                      {payout.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-5 text-[13px] text-[var(--text-muted)]">{payout.createdAt.toLocaleDateString()}</td>
                  <td className="py-3.5 px-5 text-right">
                    {payout.status === 'PENDING' ? (
                       <form action={async () => {
                         "use server";
                         await db.payout.update({ where: { id: payout.id }, data: { status: 'PAID' } });
                       }}>
                         <button type="submit" className="lm-button-success lm-button-sm">
                           <CheckCircle size={14} /> Mark Paid
                         </button>
                       </form>
                    ) : (
                      <span className="text-[var(--text-subtle)] text-xs">-</span>
                    )}
                  </td>
                </tr>
              ))}
              {payouts.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-[var(--text-subtle)] text-sm">No payouts found matching this filter.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
