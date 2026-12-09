import { db } from "@repo/database";
import {
  getTeacherMoneyCards,
  getTeacherEarningsReport,
  listPaymentDetailsEvents,
  listTeacherPayouts,
  toView,
  destinationLabel,
  type EarningsHistoryRow,
} from "@repo/live-classes";
import { formatInr } from "@/lib/format";
import { InitiatePayoutButton } from "./InitiatePayoutButton";
import { PayoutRowActions } from "./PayoutRowActions";
import { PaymentDetailsPanel, type DetailsView } from "./PaymentDetailsPanel";
import { StatusBadge } from "./StatusBadge";

const panel = { background: "var(--lm-surface)", border: "1px solid var(--border-strong)" } as const;
const th = "px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]";
const fmtDate = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const rupees = (n: number) => formatInr(n * 100); // ledger and payouts are whole rupees; formatInr takes paise

const EARNING_LABEL: Record<EarningsHistoryRow["earningStatus"], string> = {
  PENDING: "Pending",
  AVAILABLE: "Available",
  REVERSED: "Reversed",
  ADJUSTED: "Adjusted",
  PAYOUT_RESERVED: "Payout in progress",
  PAID_OUT: "Paid out",
  PAYOUT_VOID: "Payout not completed",
  PAYOUT_RETURNED: "Returned",
};

function Card({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" }) {
  return (
    <div className="rounded-lg p-4" style={panel}>
      <p className="text-[12px] text-[var(--text-muted)]">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${tone === "good" ? "text-[var(--success)]" : "text-[var(--text)]"}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-[var(--text-subtle)]">{hint}</p> : null}
    </div>
  );
}

/**
 * Everything financial about one teacher, for an admin: the five money figures,
 * payment details (masked), class-by-class earnings, and every payout with its
 * receipt. The figures come from the same functions the teacher's own dashboard
 * uses, so the two can never differ.
 */
export async function TeacherFinancialProfile({ teacherId, canManage }: { teacherId: string; canManage: boolean }) {
  const [cards, detailsRow, events, payouts, report, teacher] = await Promise.all([
    getTeacherMoneyCards(teacherId),
    db.teacherPaymentDetails.findUnique({ where: { teacherId } }),
    listPaymentDetailsEvents(teacherId, 20),
    listTeacherPayouts(teacherId, 25),
    getTeacherEarningsReport(teacherId, { range: "all", view: "all", tzOffsetMinutes: 330, limit: 15 }),
    db.teacherProfile.findUnique({ where: { userId: teacherId }, select: { name: true, status: true } }),
  ]);
  const view = toView(detailsRow);
  const detailsView: DetailsView = {
    ...view,
    submittedAt: view.submittedAt?.toISOString() ?? null,
    verifiedAt: view.verifiedAt?.toISOString() ?? null,
  };
  const classRows = report.history.rows.filter((r) => r.kind !== "PAYOUT");

  return (
    <section className="mt-6 space-y-6" aria-labelledby="fin-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="fin-title" className="text-xl font-bold text-[var(--text)]">Earnings & payouts</h2>
        {canManage && teacher ? (
          <InitiatePayoutButton
            label="Start a payout"
            teacher={{
              teacherId,
              name: teacher.name,
              available: cards.availableForPayout,
              methodLabel: view.preferredMethod === "UPI" ? "UPI" : view.preferredMethod ? "Bank transfer" : null,
              destinationMasked: detailsRow ? destinationLabel(detailsRow) : null,
              canPay: view.status === "VERIFIED" && teacher.status === "APPROVED",
            }}
          />
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card label="Lifetime earnings" value={rupees(cards.lifetimeEarnings)} hint="Teacher's 70% share" />
        <Card label="Available for payout" value={rupees(cards.availableForPayout)} tone="good" />
        <Card label="Total received" value={rupees(cards.totalReceived)} hint="Confirmed paid" />
        <Card label="Pending payout" value={rupees(cards.pendingPayout)} hint="Reserved, not yet confirmed" />
        <Card label="Platform commission" value={rupees(cards.totalCommission)} hint="30% of class revenue" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2 space-y-6">
          <div className="rounded-lg" style={panel}>
            <div className="border-b border-[var(--border-strong)] px-5 py-3">
              <h3 className="text-base font-semibold text-[var(--text)]">Payout history</h3>
            </div>
            {payouts.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-[var(--text-muted)]">No payouts yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-[var(--border-strong)] bg-[var(--surface-inset)]">
                      <th scope="col" className={th}>Reference</th>
                      <th scope="col" className={th}>Amount</th>
                      <th scope="col" className={th}>Status</th>
                      <th scope="col" className={th}>UTR</th>
                      <th scope="col" className={th}>Date</th>
                      {canManage ? <th scope="col" className={`${th} text-right`}>Action</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {payouts.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3 font-mono text-[12px]">{p.payoutReference ?? p.id.slice(0, 8)}</td>
                        <td className="px-4 py-3 tabular-nums">{rupees(p.amount)}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={p.status} />
                          {p.failureReason ? <p className="mt-1 max-w-[200px] text-[11px] text-[var(--text-subtle)]">{p.failureReason}</p> : null}
                        </td>
                        <td className="px-4 py-3 font-mono text-[12px]">{p.utr ?? "—"}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-[var(--text-muted)]">{fmtDate(p.paidAt ?? p.createdAt)}</td>
                        {canManage ? (
                          <td className="px-4 py-3">
                            <PayoutRowActions
                              payout={{
                                id: p.id,
                                amount: p.amount,
                                status: p.status,
                                payoutReference: p.payoutReference,
                                teacherName: teacher?.name ?? "",
                                methodLabel: p.methodLabel,
                                destinationMasked: p.destinationMasked,
                                hasReceipt: p.hasReceipt,
                              }}
                            />
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-lg" style={panel}>
            <div className="border-b border-[var(--border-strong)] px-5 py-3">
              <h3 className="text-base font-semibold text-[var(--text)]">Class-wise earnings</h3>
              <p className="text-xs text-[var(--text-subtle)]">Most recent {classRows.length} settled classes. Each class is split once: 30% platform, 70% teacher.</p>
            </div>
            {classRows.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-[var(--text-muted)]">No settled classes yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-[var(--border-strong)] bg-[var(--surface-inset)]">
                      <th scope="col" className={th}>Class</th>
                      <th scope="col" className={th}>Student</th>
                      <th scope="col" className={`${th} text-right`}>Paid by student</th>
                      <th scope="col" className={`${th} text-right`}>Commission</th>
                      <th scope="col" className={`${th} text-right`}>Teacher share</th>
                      <th scope="col" className={th}>Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {classRows.map((r) => (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap px-4 py-3 text-[var(--text-muted)]">{fmtDate(r.classDate ?? r.paymentDate)}</td>
                        <td className="px-4 py-3">{r.studentName ?? "—"}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{rupees(r.gross)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-[var(--text-muted)]">{rupees(r.commission)}</td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">{rupees(r.teacher)}</td>
                        <td className="px-4 py-3 text-[var(--text-muted)]">
                          {EARNING_LABEL[r.earningStatus]}
                          {r.refundStatus !== "NONE" ? ` · ${r.refundStatus === "FULL" ? "refunded" : "part refunded"}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <PaymentDetailsPanel
          teacherId={teacherId}
          view={detailsView}
          events={events.map((e) => ({ id: e.id, action: e.action, detailsVersion: e.detailsVersion, reason: e.reason, at: e.createdAt.toISOString() }))}
        />
      </div>
    </section>
  );
}
