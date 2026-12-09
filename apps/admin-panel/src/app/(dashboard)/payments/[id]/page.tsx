import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PaymentInvoiceCard } from "@/components/invoices/InvoiceActions";
import { formatDateTime, formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePermission("payments:view");
  const { id } = await params;

  const paymentData = await db.payment.findUnique({
    where: { id },
    include: {
      user: { select: { email: true } },
      invoice: { select: { id: true, invoiceNumber: true, status: true, emailStatus: true, lastError: true } },
      booking: {
        include: {
          teacher: true
        }
      }
    }
  });

  if (!paymentData) {
    return notFound();
  }

  // Bypass TS strict inference bugs in Next.js build
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const payment = paymentData as any;

  const isBooking = !!payment.booking;
  // Booking amounts are coins (1 coin = ₹1); every figure on this page is in
  // paise, so a booking's are scaled by 100. A coin purchase has no class
  // split yet: commission and teacher earnings only exist once a class settles
  // and are in the earnings ledger, so they are not shown here.
  const COINS_TO_PAISE = 100;
  const bookingTotal = isBooking ? payment.booking.amountPaid * COINS_TO_PAISE : payment.amount;
  // If GST is strictly 18%, we reverse calculate it from the total.
  // Base = Total / 1.18; GST = Total - Base
  const gst = isBooking ? Math.round(bookingTotal - (bookingTotal / 1.18)) : 0;
  const courseFee = bookingTotal - gst;
  const lmShare: number | null = isBooking ? payment.booking.commissionAmount * COINS_TO_PAISE : null;
  const teacherShare: number | null = isBooking ? payment.booking.teacherEarnings * COINS_TO_PAISE : null;

  const getStatusStyle = (status: string) => {
    if (status === 'SUCCESS') return "lm-status lm-status--teal";
    if (status === 'FAILED') return "lm-status lm-status--red";
    return "lm-status lm-status--amber";
  };

  return (
    <div className="mx-auto max-w-[1230px] px-6 pb-4 pt-2 max-[900px]:px-5 max-[640px]:px-4">
      <div className="flex items-start gap-4">
        <Link href="/payments" className="lm-icon-button mt-1 bg-[var(--lm-paper-muted)]" aria-label="Back to payments">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <div className="mb-1 flex items-center gap-2 text-[11px] font-medium text-[var(--lm-subtle)]">
            <span>Payments</span><span aria-hidden="true">/</span><span className="text-[var(--lm-muted)]">Transaction</span>
          </div>
          <h1 className="lm-page-title">Transaction <span className="lm-mono">#{payment.id.split('-')[0].toUpperCase()}</span></h1>
          <p className="lm-body-copy mt-1">Detailed view of payment authorization, fees, and revenue splits.</p>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="lm-panel overflow-hidden" aria-labelledby="payment-details-title">
          <div className="flex items-center justify-between border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)] px-5 py-3">
            <h2 id="payment-details-title" className="text-[14px] font-bold text-[var(--lm-ink-strong)]">Payment Details</h2>
            <span className={getStatusStyle(payment.status)}>{payment.status}</span>
          </div>
          
          <div className="px-5 py-4 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">Transaction Date</span>
              <span className="text-[13px] font-semibold text-[var(--lm-ink)]">{formatDateTime(payment.createdAt)}</span>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">Student Email</span>
              <span className="text-[13px] font-semibold text-[var(--lm-ink)]">{payment.user.email}</span>
            </div>
            {isBooking && (
              <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
                <span className="text-[12px] font-medium text-[var(--lm-muted)]">Booking Type</span>
                <span className="text-[13px] font-semibold text-[var(--lm-ink)]">{payment.booking.type || "Custom Booking"}</span>
              </div>
            )}
            {isBooking && payment.booking.teacher && (
              <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
                <span className="text-[12px] font-medium text-[var(--lm-muted)]">Assigned Teacher</span>
                <span className="text-[13px] font-semibold text-[var(--lm-ink)]">{payment.booking.teacher.name || payment.booking.teacher.id}</span>
              </div>
            )}
            <div className="flex items-center justify-between pb-1">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">Gateway Reference</span>
              <span className="lm-mono text-[12px] font-semibold text-[var(--lm-ink)]">{payment.gatewayPaymentId || payment.gatewayOrderId || "N/A"}</span>
            </div>
          </div>
        </section>

        <section className="lm-panel overflow-hidden" aria-labelledby="financial-breakdown-title">
          <div className="flex items-center justify-between border-b border-[var(--lm-line)] bg-[var(--lm-paper-muted)] px-5 py-3">
            <h2 id="financial-breakdown-title" className="text-[14px] font-bold text-[var(--lm-ink-strong)]">Financial Breakdown</h2>
          </div>
          
          <div className="px-5 py-4 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">Course Fee (Base)</span>
              <span className="text-[13px] font-semibold text-[var(--lm-ink)]">{formatInr(courseFee)}</span>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">GST (18%)</span>
              <span className="text-[13px] font-semibold text-[var(--lm-ink)]">{formatInr(gst)}</span>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
              <span className="text-[12px] font-bold text-[var(--lm-ink-strong)]">Total Paid by Student</span>
              <span className="text-[14px] font-bold text-[var(--lm-ink-strong)]">{formatInr(payment.amount)}</span>
            </div>
            
            <div className="pt-2"></div>
            
            <div className="flex items-center justify-between border-b border-[var(--lm-line)] pb-4">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">LM Commission (30%)</span>
              <span className="text-[13px] font-bold text-[var(--lm-teal-deep)]">{formatInr(lmShare)}</span>
            </div>
            <div className="flex items-center justify-between pb-1">
              <span className="text-[12px] font-medium text-[var(--lm-muted)]">Teacher Share (70%)</span>
              <span className="text-[13px] font-bold text-[var(--lm-ink)]">{formatInr(teacherShare)}</span>
            </div>
          </div>
        </section>
      </div>

      <PaymentInvoiceCard
        paymentId={payment.id}
        paymentStatus={payment.status}
        invoice={payment.invoice ?? null}
      />
    </div>
  );
}
