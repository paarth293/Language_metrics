import { Inbox } from "lucide-react";
import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import Link from "next/link";
import { Pagination } from "@/components/Pagination";
import { formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function PaymentsPage(props: { searchParams: Promise<{ q?: string; page?: string }> }) {
  await requirePagePermission("payments:view");
  const searchParams = await props.searchParams;

  const page = Math.max(parseInt(searchParams.page || "1", 10), 1);
  const pageSize = 20;
  const skip = (page - 1) * pageSize;

  const [payments, totalCount] = await Promise.all([
    db.payment.findMany({
      select: {
        id: true,
        amount: true,
        status: true,
        user: { select: { email: true, role: true } },
        booking: { select: { commissionAmount: true, teacherEarnings: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: pageSize
    }),
    db.payment.count()
  ]);

  const totalPages = Math.ceil(totalCount / pageSize);

  const getStatusStyle = (status: string) => {
    if (status === 'SUCCESS') return "lm-status lm-status--teal";
    if (status === 'FAILED') return "lm-status lm-status--red";
    return "lm-status lm-status--amber";
  };

  return (
    <div className="mx-auto max-w-[1230px] px-6 pb-4 pt-2 max-[900px]:px-5 max-[640px]:px-4">
      <div className="flex flex-col gap-3">
        <div>
          <div className="mb-1 flex items-center gap-2 text-[11px] font-medium text-[var(--lm-subtle)]">
            <span>Dashboard</span><span aria-hidden="true">/</span><span className="text-[var(--lm-muted)]">Payments</span>
          </div>
          <h1 className="lm-page-title">Payments & Revenue Management</h1>
          <p className="lm-body-copy mt-1">Monitor transactions, track platform commissions, and manage teacher earnings.</p>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--lm-line)]">
          <nav aria-label="Payment views" className="flex min-w-0 gap-6 overflow-x-auto">
            <Link href="/payments" aria-current="page" className="border-b-2 border-[var(--lm-teal)] px-1 pb-3 text-[12px] font-semibold text-[var(--lm-teal-deep)] transition-colors">
              All Transactions
            </Link>
          </nav>
        </div>
      </div>

      <section className="lm-panel mt-3 overflow-hidden" aria-labelledby="payments-directory-title">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--lm-line)] px-5 py-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 id="payments-directory-title" className="text-[16px] font-bold tracking-[-0.02em] text-[var(--lm-ink-strong)]">Transactions</h2>
              <span className="rounded-full bg-[var(--lm-teal-soft)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--lm-teal-deep)]">{totalCount} records</span>
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--lm-muted)]">Global transaction ledger.</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <caption className="sr-only">Payments directory</caption>
            <thead>
              <tr className="border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)]">
                <th scope="col" className="px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">Order ID</th>
                <th scope="col" className="px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">Student</th>
                <th scope="col" className="px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">Total Paid</th>
                <th scope="col" className="px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">LM Share</th>
                <th scope="col" className="px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">Teacher Share</th>
                <th scope="col" className="px-5 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">Status</th>
                <th scope="col" className="px-5 py-2.5 text-right text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--lm-line)]">
              {payments.map((payment) => {
                const isBooking = !!payment.booking;
                // Booking amounts are coins (₹1 each); this table is in paise. A coin
                // purchase has no class split yet (commission is earned when a class
                // settles, and lives in the earnings ledger), so it shows no share.
                const lmShare = isBooking ? payment.booking!.commissionAmount * 100 : null;
                const teacherShare = isBooking ? payment.booking!.teacherEarnings * 100 : null;
                
                return (
                  <tr key={payment.id} className="group transition-colors hover:bg-[var(--lm-hover)]">
                    <td className="px-5 py-3">
                      <p className="lm-mono text-[12px] text-[var(--lm-muted)]">{payment.id.split('-')[0].toUpperCase()}</p>
                    </td>
                    <td className="px-5 py-3">
                      <p className="text-[12px] font-bold text-[var(--lm-ink)]">{payment.user.email}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--lm-subtle)] capitalize">{payment.user.role.toLowerCase()}</p>
                    </td>
                    <td className="px-5 py-3">
                      <p className="text-[12px] font-semibold text-[var(--lm-ink-strong)]">{formatInr(payment.amount)}</p>
                    </td>
                    <td className="px-5 py-3">
                      <p className="text-[12px] font-medium text-[var(--brand-gold-text)]">{formatInr(lmShare)}</p>
                    </td>
                    <td className="px-5 py-3">
                      <p className="text-[12px] font-medium text-[var(--lm-ink)]">{formatInr(teacherShare)}</p>
                    </td>
                    <td className="px-5 py-3">
                      <span className={getStatusStyle(payment.status)}>
                        {payment.status}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link href={`/payments/${payment.id}`} prefetch={false} className="inline-flex min-h-9 items-center rounded-lg border border-[var(--lm-line)] px-3 text-[11px] font-bold text-[var(--lm-teal-deep)] transition-colors hover:border-[var(--lm-teal)] hover:bg-[var(--lm-teal-soft)]">
                        View
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <span className="lm-empty-icon"><Inbox size={19} aria-hidden="true" /></span>
                    <p className="mt-4 text-[13px] font-bold text-[var(--lm-ink)]">No transactions found.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination currentPage={page} totalPages={totalPages} />
      </section>
    </div>
  );
}
