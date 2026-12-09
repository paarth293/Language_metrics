import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { InvoiceRowActions, SyncInvoicesButton } from "@/components/invoices/InvoiceActions";
import { formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

function inr(paise: number): string {
  return formatInr(paise);
}

export default async function InvoicesPage() {
  await requirePagePermission("invoices:manage");
  const invoices = await db.invoice.findMany({ orderBy: { createdAt: "desc" } });

  const cardStyle = { background: "var(--lm-surface)", border: "1px solid var(--border-strong)" };
  const statusColors: Record<string, string> = {
    DRAFT: "var(--text-subtle)",
    PDF_FAILED: "var(--danger)",
    ISSUED: "var(--brand-gold-text)",
    PAID: "var(--success)",
    CANCELLED: "var(--danger)",
    CREDIT_NOTE: "#22d3ee",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex justify-between items-center">
        <div>
          <h1 style={{ color: "var(--text)" }} className="text-2xl font-bold tracking-tight">GST &amp; Invoices</h1>
          <p style={{ color: "var(--text-muted)" }} className="text-[13px] mt-1">Generate and download GST-compliant invoices.</p>
        </div>
        <SyncInvoicesButton />
      </div>

      <div style={cardStyle} className="rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ background: "var(--surface-inset)", borderBottom: "1px solid var(--border-strong)" }}>
                {["Invoice #", "Order", "Place of Supply", "Gross", "Tax", "Total", "Status", "Email", "Action"].map((h) => (
                  <th key={h} style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id} style={{ borderBottom: "1px solid var(--border)" }} className="hover:bg-[var(--surface-inset)] transition-colors">
                  <td style={{ color: "var(--brand-gold-text)" }} className="py-3.5 px-5 text-[13px] font-bold">{inv.invoiceNumber}</td>
                  <td style={{ color: "var(--text)" }} className="py-3.5 px-5 text-[13px]">{inv.orderId.slice(0, 14)}</td>
                  <td style={{ color: "var(--text-muted)" }} className="py-3.5 px-5 text-[12px]">
                    {inv.placeOfSupply ?? "—"}
                    {inv.placeOfSupplySource === "DEFAULT_FALLBACK" ? " (Fallback)" : ""}
                  </td>
                  <td style={{ color: "var(--text-muted)" }} className="py-3.5 px-5 text-[13px]">{inr(inv.grossAmount)}</td>
                  <td style={{ color: "var(--text-muted)" }} className="py-3.5 px-5 text-[13px]">{inr(inv.taxAmount)}</td>
                  <td style={{ color: "var(--text)" }} className="py-3.5 px-5 text-[13px] font-medium">{inr(inv.totalAmount)}</td>
                  <td className="py-3.5 px-5">
                    <span style={{ color: statusColors[inv.status] ?? "var(--text-muted)" }} className="px-2 py-0.5 rounded text-[11px] font-medium">{inv.status}</span>
                  </td>
                  <td className="py-3.5 px-5">
                    <span style={{ color: inv.emailStatus === "SENT" ? "var(--success)" : inv.emailStatus === "FAILED_EMAIL" ? "var(--danger)" : "var(--text-muted)" }} className="text-[11px] font-medium">
                      {inv.emailStatus}
                    </span>
                    {inv.emailStatus === "FAILED_EMAIL" && inv.lastError && (
                      <p
                        title={inv.lastError}
                        style={{ color: "var(--danger)" }}
                        className="text-[11px] mt-0.5 max-w-[240px] truncate"
                      >
                        {inv.lastError}
                      </p>
                    )}
                  </td>
                  <td className="py-3.5 px-5">
                    <InvoiceRowActions invoiceId={inv.id} hasEmail={Boolean(inv.payerEmail)} />
                  </td>
                </tr>
              ))}
              {invoices.length === 0 && (
                <tr><td colSpan={9} className="py-14 text-center"><p style={{ color: "var(--text-muted)" }} className="text-[13px]">No invoices yet.</p></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
