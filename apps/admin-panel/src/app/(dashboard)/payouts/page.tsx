import Link from "next/link";
import { Download, Inbox } from "lucide-react";
import { db } from "@repo/database";
import { getPayoutReport, getPlatformPayoutPosition, listPayableTeachers, PAYOUT_METHODS, PAYOUT_STATUSES } from "@repo/live-classes";
import { requirePermission } from "@/lib/guards";
import { formatInr } from "@/lib/format";
import { parsePayoutFilters } from "@/lib/payout-filters";
import { Pagination } from "@/components/Pagination";
import { InitiatePayoutButton } from "@/components/payouts/InitiatePayoutButton";
import { PayoutRowActions } from "@/components/payouts/PayoutRowActions";
import { RetryEmailsButton } from "@/components/payouts/RetryEmailsButton";
import { StatusBadge } from "@/components/payouts/StatusBadge";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;
const rupees = (n: number) => formatInr(n * 100); // payouts are whole rupees; formatInr takes paise
const th = "px-4 py-2.5 text-left text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--lm-subtle)]";
const fmt = (d: Date | null) => (d ? d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" }) {
  return (
    <div className="lm-panel px-5 py-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">{label}</p>
      <p className={`mt-1.5 text-[22px] font-bold tabular-nums ${tone === "warn" ? "text-[var(--warning)]" : "text-[var(--lm-ink-strong)]"}`}>{value}</p>
      {hint ? <p className="mt-1 text-[11px] text-[var(--lm-muted)]">{hint}</p> : null}
    </div>
  );
}

export default async function PayoutsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requirePermission("payouts:manage");
  const params = await props.searchParams;
  const { filters, form, errors } = parsePayoutFilters(params);
  const page = Math.max(parseInt(typeof params.page === "string" ? params.page : "1", 10) || 1, 1);

  const [position, payable, report, awaiting, emailsWaiting, payoutTeachers] = await Promise.all([
    getPlatformPayoutPosition(),
    listPayableTeachers(),
    getPayoutReport({ ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    db.teacherPaymentDetails.findMany({
      where: { status: "PENDING_VERIFICATION" },
      select: { teacherId: true, submittedAt: true, teacher: { select: { name: true } } },
      orderBy: { submittedAt: "asc" },
      take: 20,
    }),
    db.financialEmail.count({ where: { status: { in: ["PENDING", "FAILED"] }, attempts: { lt: 8 } } }),
    db.teacherProfile.findMany({ where: { payouts: { some: {} } }, select: { userId: true, name: true }, orderBy: { name: "asc" }, take: 300 }),
  ]);

  const totalPages = Math.max(Math.ceil(report.total / PAGE_SIZE), 1);
  const exportQuery = new URLSearchParams(Object.entries({ status: form.status, method: form.method, teacher: form.teacherId, from: form.from, to: form.to }).filter(([, v]) => v)).toString();
  const filtered = Boolean(form.status || form.method || form.teacherId || form.from || form.to);

  return (
    <div className="mx-auto max-w-[1230px] space-y-6 px-6 pb-10 pt-2 max-[640px]:px-4">
      <div>
        <div className="mb-1 flex items-center gap-2 text-[11px] font-medium text-[var(--lm-subtle)]"><span>Finance</span><span aria-hidden="true">/</span><span className="text-[var(--lm-muted)]">Teacher payouts</span></div>
        <h1 className="lm-page-title">Teacher payouts</h1>
        <p className="lm-body-copy mt-1">You send the money from your bank, then record the reference here. The system keeps the ledger, the receipt and the emails.</p>
      </div>

      <RetryEmailsButton waiting={emailsWaiting} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Owed to teachers" value={rupees(position.liability)} hint="Available now" />
        <Stat label="In progress" value={rupees(position.inFlight)} hint="Reserved, awaiting transfer" tone={position.inFlight > 0 ? "warn" : undefined} />
        <Stat label="Paid out" value={rupees(position.paid)} hint="Confirmed with a UTR" />
        <Stat label="Failed" value={rupees(position.failed)} hint="Returned to balances" />
        <Stat label="Platform commission" value={rupees(position.commissionEarned)} hint="30% of class revenue" />
      </div>
      <p className="-mt-3 text-[12px] text-[var(--lm-muted)]">
        {position.reconciled
          ? "Ledger and payouts reconcile: every reserved rupee is a payout, and every payout is on the ledger."
          : `Ledger and payout records differ by ${rupees(Math.abs(position.difference))}. Do not pay until this is explained (see Finance → Earnings & commission).`}
      </p>

      {awaiting.length > 0 ? (
        <section className="lm-panel overflow-hidden" aria-labelledby="awaiting-title">
          <div className="border-b border-[var(--lm-line)] px-5 py-3.5">
            <h2 id="awaiting-title" className="text-[15px] font-bold text-[var(--lm-ink-strong)]">Payment details to verify <span className="ml-1 rounded-full bg-[var(--lm-teal-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--lm-teal-deep)]">{awaiting.length}</span></h2>
            <p className="mt-0.5 text-[11px] text-[var(--lm-muted)]">Teachers cannot be paid until an admin has checked their bank or UPI details.</p>
          </div>
          <ul className="divide-y divide-[var(--lm-line)]">
            {awaiting.map((a) => (
              <li key={a.teacherId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13px]">
                <span><span className="font-semibold text-[var(--lm-ink)]">{a.teacher.name}</span> <span className="text-[var(--lm-subtle)]">submitted {fmt(a.submittedAt)}</span></span>
                <Link href={`/teachers/${a.teacherId}#pd-title`} className="lm-button-secondary lm-button-sm">Review details</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="lm-panel overflow-hidden" aria-labelledby="ready-title">
        <div className="border-b border-[var(--lm-line)] px-5 py-3.5">
          <h2 id="ready-title" className="text-[15px] font-bold text-[var(--lm-ink-strong)]">Ready to pay</h2>
          <p className="mt-0.5 text-[11px] text-[var(--lm-muted)]">Approved teachers with money available or a payout in progress. Paying is usually done once a month.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <caption className="sr-only">Teachers with available earnings</caption>
            <thead>
              <tr className="border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)]">
                <th scope="col" className={th}>Teacher</th>
                <th scope="col" className={`${th} text-right`}>Available</th>
                <th scope="col" className={`${th} text-right`}>In progress</th>
                <th scope="col" className={th}>Pay to</th>
                <th scope="col" className={th}>Details</th>
                <th scope="col" className={`${th} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--lm-line)]">
              {payable.map((t) => (
                <tr key={t.teacherId} className="hover:bg-[var(--lm-hover)]">
                  <td className="px-4 py-3"><Link href={`/teachers/${t.teacherId}`} className="font-semibold text-[var(--lm-ink)] hover:underline">{t.name}</Link><p className="text-[11px] text-[var(--lm-subtle)]">{t.email}</p></td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{rupees(t.available)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-[var(--lm-muted)]">{t.pendingPayout ? rupees(t.pendingPayout) : "—"}</td>
                  <td className="px-4 py-3 text-[12px]">{t.methodLabel ? <>{t.methodLabel}<br /><span className="font-mono text-[11px] text-[var(--lm-subtle)]">{t.destinationMasked}</span></> : "—"}</td>
                  <td className="px-4 py-3"><StatusBadge status={t.detailsStatus} /></td>
                  <td className="px-4 py-3 text-right">
                    {t.canPay ? (
                      <InitiatePayoutButton teacher={{ teacherId: t.teacherId, name: t.name, available: t.available, methodLabel: t.methodLabel, destinationMasked: t.destinationMasked, canPay: t.canPay }} />
                    ) : (
                      <Link href={`/teachers/${t.teacherId}#pd-title`} className="text-[12px] font-semibold text-[var(--lm-teal-deep)] hover:underline">
                        {t.detailsStatus === "PENDING_VERIFICATION" ? "Verify details" : "Details needed"}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
              {payable.length === 0 ? (
                <tr><td colSpan={6} className="px-6 py-12 text-center"><span className="lm-empty-icon"><Inbox size={19} aria-hidden="true" /></span><p className="mt-3 text-[13px] font-bold text-[var(--lm-ink)]">No one is waiting to be paid</p><p className="mx-auto mt-1 max-w-[340px] text-[11px] text-[var(--lm-subtle)]">Teachers appear here once a class settles and their earnings are available.</p></td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="lm-panel overflow-hidden" aria-labelledby="history-title">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--lm-line)] px-5 py-3.5">
          <div>
            <h2 id="history-title" className="text-[15px] font-bold text-[var(--lm-ink-strong)]">Payout history</h2>
            <p className="mt-0.5 text-[11px] text-[var(--lm-muted)]">{report.total} payout{report.total === 1 ? "" : "s"}{filtered ? " match these filters" : ""}</p>
          </div>
          <a href={`/api/payouts/export${exportQuery ? `?${exportQuery}` : ""}`} className="lm-button-secondary lm-button-sm" download><Download size={14} aria-hidden="true" /> Export CSV</a>
        </div>

        <form method="get" className="flex flex-wrap items-end gap-3 border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)] px-5 py-3.5" aria-label="Filter payouts">
          <label className="text-[11px] font-semibold text-[var(--lm-muted)]">Status
            <select name="status" defaultValue={form.status} className="lm-input mt-1 block min-w-[130px]">
              <option value="">All</option>
              {PAYOUT_STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-semibold text-[var(--lm-muted)]">Method
            <select name="method" defaultValue={form.method} className="lm-input mt-1 block min-w-[130px]">
              <option value="">All</option>
              {PAYOUT_METHODS.map((m) => <option key={m} value={m}>{m === "UPI" ? "UPI" : "Bank transfer"}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-semibold text-[var(--lm-muted)]">Teacher
            <select name="teacher" defaultValue={form.teacherId} className="lm-input mt-1 block min-w-[170px]">
              <option value="">All teachers</option>
              {payoutTeachers.map((t) => <option key={t.userId} value={t.userId}>{t.name}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-semibold text-[var(--lm-muted)]">From
            <input type="date" name="from" defaultValue={form.from} className="lm-input mt-1 block" />
          </label>
          <label className="text-[11px] font-semibold text-[var(--lm-muted)]">To
            <input type="date" name="to" defaultValue={form.to} className="lm-input mt-1 block" />
          </label>
          <button type="submit" className="lm-button-primary lm-button-sm">Apply</button>
          {filtered ? <Link href="/payouts" className="lm-button-ghost lm-button-sm">Clear</Link> : null}
        </form>
        {errors.length > 0 ? <p role="alert" className="px-5 pt-3 text-[12px] text-[var(--warning)]">{errors.join(" ")}</p> : null}

        {filtered ? (
          <dl className="flex flex-wrap gap-x-8 gap-y-1 border-b border-[var(--lm-line)] px-5 py-3 text-[12px]">
            {PAYOUT_STATUSES.filter((s) => report.summary[s].count > 0).map((s) => (
              <div key={s} className="flex items-center gap-2"><dt><StatusBadge status={s} /></dt><dd className="tabular-nums text-[var(--lm-muted)]">{report.summary[s].count} · {rupees(report.summary[s].amount)}</dd></div>
            ))}
          </dl>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-[13px]">
            <caption className="sr-only">Teacher payouts</caption>
            <thead>
              <tr className="border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)]">
                <th scope="col" className={th}>Reference</th>
                <th scope="col" className={th}>Teacher</th>
                <th scope="col" className={`${th} text-right`}>Amount</th>
                <th scope="col" className={th}>Method</th>
                <th scope="col" className={th}>Status</th>
                <th scope="col" className={th}>UTR</th>
                <th scope="col" className={th}>Date</th>
                <th scope="col" className={`${th} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--lm-line)]">
              {report.rows.map((p) => (
                <tr key={p.id} className="hover:bg-[var(--lm-hover)]">
                  <td className="px-4 py-3 font-mono text-[12px]">{p.payoutReference ?? p.id.slice(0, 8).toUpperCase()}</td>
                  <td className="px-4 py-3"><Link href={`/teachers/${p.teacherId}`} className="font-semibold text-[var(--lm-ink)] hover:underline">{p.teacherName}</Link></td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums">{rupees(p.amount)}</td>
                  <td className="px-4 py-3 text-[12px]">{p.methodLabel ?? "—"}{p.destinationMasked ? <><br /><span className="font-mono text-[11px] text-[var(--lm-subtle)]">{p.destinationMasked}</span></> : null}</td>
                  <td className="px-4 py-3"><StatusBadge status={p.status} />{p.failureReason ? <p className="mt-1 max-w-[180px] text-[11px] text-[var(--lm-subtle)]">{p.failureReason}</p> : null}</td>
                  <td className="px-4 py-3 font-mono text-[12px]">{p.utr ?? "—"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-[12px] text-[var(--lm-muted)]">{fmt(p.paidAt ?? p.createdAt)}</td>
                  <td className="px-4 py-3">
                    <PayoutRowActions payout={{ id: p.id, amount: p.amount, status: p.status, payoutReference: p.payoutReference, teacherName: p.teacherName, methodLabel: p.methodLabel, destinationMasked: p.destinationMasked, hasReceipt: p.hasReceipt }} />
                  </td>
                </tr>
              ))}
              {report.rows.length === 0 ? (
                <tr><td colSpan={8} className="px-6 py-14 text-center"><span className="lm-empty-icon"><Inbox size={19} aria-hidden="true" /></span><p className="mt-3 text-[13px] font-bold text-[var(--lm-ink)]">{filtered ? "No payouts match these filters" : "No payouts yet"}</p>{filtered ? <Link href="/payouts" className="lm-button-secondary mt-4 min-h-9 px-3 text-[11px]">Clear filters</Link> : <p className="mx-auto mt-1 max-w-[320px] text-[11px] text-[var(--lm-subtle)]">Start a payout from the list above.</p>}</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <Pagination currentPage={page} totalPages={totalPages} />
      </section>
      <p className="text-[11px] text-[var(--lm-subtle)]">Signed in as {admin.name}. Every action on this page is recorded in the audit log.</p>
    </div>
  );
}
