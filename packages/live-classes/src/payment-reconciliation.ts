/**
 * Safety net for payments whose confirmation never arrived.
 *
 * Checkout confirms a payment only while the student's tab is open, and the
 * webhook can be missed, misconfigured or rejected. Either way Cashfree has
 * the money and we have an order stuck at CREATED (or FAILED, after an
 * earlier attempt failed). This sweep asks Cashfree
 * about every unconfirmed order in a window and settles it through the same
 * idempotent functions checkout and the webhook use, so a payment confirmed
 * by all three is still fulfilled once.
 */
import { db } from "@repo/database";
import { CashfreeOrderNotFoundError, fetchCashfreeOrder, fetchCashfreeRefund, fetchSuccessfulPayment, type GatewayPayment } from "./cashfree";
import { settlePayment } from "./coin-payments";
import { flagPaymentForReview, isPermanentPaymentError, reportPaymentIncident } from "./payment-incidents";
import { transitionOrder } from "./payment-order-status";
import { completeRefund, refundIdFor } from "./payment-refunds";
import { SWEEP_BUDGET_MS, sweepInBatches } from "./cron-lock";
import { settleRecordingPayment } from "./recording-payments";
import { ensureInvoiceForPayment, processPendingInvoices } from "./invoices";

/** Leave orders this young alone: the student is probably still paying. */
const MIN_AGE_MS = 10 * 60_000;
/** Cashfree orders expire well before this; older rows are only reported. */
const MAX_AGE_MS = 72 * 60 * 60_000;
/** Unpaid and older than this is worth a human look. */
const STUCK_AFTER_MS = 60 * 60_000;
/**
 * Alert only for orders that crossed STUCK_AFTER_MS within this window (about
 * two 10-minute sweeps), so one stuck order pages once, not every sweep.
 */
const STUCK_ALERT_WINDOW_MS = 20 * 60_000;
const BATCH_SIZE = 50;

export interface PaymentReconciliationSummary {
  checked: number;
  settled: string[];
  /** Paid but unsettleable; parked at NEEDS_REVIEW. */
  flagged: string[];
  expired: string[];
  /** Admin refunds Cashfree completed while the webhook was missed. */
  refunded: string[];
  stuck: string[];
  failed: Array<{ orderId: string; error: string }>;
  /** Batches of up to BATCH_SIZE processed this run (orders and refunds). */
  batches: number;
  /** True when the run stopped at its time budget with rows possibly left. */
  budgetExhausted: boolean;
  invoices?: { createdOrChecked: number; retried: number; skipped: boolean };
}

/** Order ids are our receipts, so the prefix says which flow owns the payment. */
export async function settleGatewayPayment(payment: GatewayPayment): Promise<string | null> {
  if (payment.order_id.startsWith("rec_")) return settleRecordingPayment(payment);
  return settlePayment(payment);
}

export async function reconcilePaymentOrders(
  now: Date = new Date(),
  { budgetMs = SWEEP_BUDGET_MS }: { budgetMs?: number } = {},
): Promise<PaymentReconciliationSummary> {
  const summary: PaymentReconciliationSummary = { checked: 0, settled: [], flagged: [], expired: [], refunded: [], stuck: [], failed: [], batches: 0, budgetExhausted: false };
  const newlyStuck: string[] = [];
  const started = Date.now();
  const unconfirmed = await sweepInBatches({
    batchSize: BATCH_SIZE,
    budgetMs,
    fetchBatch: (excludeIds, take) => db.paymentOrder.findMany({
      where: {
        // FAILED orders stay payable, so a later success can be missed too.
        status: { in: ["CREATED", "FAILED"] },
        createdAt: { lte: new Date(now.getTime() - MIN_AGE_MS), gte: new Date(now.getTime() - MAX_AGE_MS) },
        ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
      },
      orderBy: { createdAt: "asc" },
      take,
    }),
    handle: async (order) => {
      summary.checked++;
      try {
        let payment: GatewayPayment | null;
        try {
          payment = await fetchSuccessfulPayment(order.orderId);
        } catch (error) {
          if (!(error instanceof CashfreeOrderNotFoundError)) throw error;
          // Our row was saved but its Cashfree order never made (#10): a crash
          // between the two steps, or Cashfree rejected it. Nothing can be
          // paid, so it expires quietly. MIN_AGE_MS keeps in-flight requests out.
          if (await transitionOrder(db, { id: order.id }, "EXPIRED")) summary.expired.push(order.orderId);
          return;
        }
        if (payment) {
          try {
            const paymentId = await settleGatewayPayment(payment);
            summary.settled.push(order.orderId);
            if (paymentId) {
              await ensureInvoiceForPayment(paymentId);
            }
          } catch (error) {
            if (!isPermanentPaymentError(error)) throw error;
            await flagPaymentForReview(payment, error.message);
            summary.flagged.push(order.orderId);
          }
          return;
        }
        const { status } = await fetchCashfreeOrder(order.orderId);
        if (status === "EXPIRED" || status === "TERMINATED") {
          // Conditional so a payment settled meanwhile is never overwritten.
          if (await transitionOrder(db, { id: order.id }, "EXPIRED")) summary.expired.push(order.orderId);
          return;
        }
        const age = now.getTime() - order.createdAt.getTime();
        if (age > STUCK_AFTER_MS) {
          summary.stuck.push(order.orderId);
          if (age <= STUCK_AFTER_MS + STUCK_ALERT_WINDOW_MS) newlyStuck.push(order.orderId);
        }
      } catch (error) {
        summary.failed.push({ orderId: order.orderId, error: error instanceof Error ? error.message : String(error) });
      }
    },
  });
  // Refunds get whatever budget the orders left.
  const refunds = unconfirmed.budgetExhausted
    ? { batches: 0, budgetExhausted: true }
    : await sweepInBatches({
      batchSize: BATCH_SIZE,
      budgetMs: Math.max(0, budgetMs - (Date.now() - started)),
      fetchBatch: (excludeIds, take) => db.paymentOrder.findMany({
        where: {
          status: "REFUND_PENDING",
          updatedAt: { lte: new Date(now.getTime() - MIN_AGE_MS) },
          ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
        },
        orderBy: { updatedAt: "asc" },
        take,
      }),
      handle: async (order) => {
        summary.checked++;
        try {
          const { status } = await fetchCashfreeRefund(order.orderId, refundIdFor(order.orderId));
          if (status === "SUCCESS" && (await completeRefund(order.orderId))) summary.refunded.push(order.orderId);
          else if (status === "CANCELLED") {
            summary.stuck.push(order.orderId);
            // Alert once: only the sweep that first marks the refund FAILED reports it.
            const marked = await db.payment.updateMany({ where: { gatewayPaymentId: `refund:${refundIdFor(order.orderId)}`, status: "PENDING" }, data: { status: "FAILED" } });
            if (marked.count) {
              await reportPaymentIncident({ kind: "refund_failed", orderId: order.orderId, refundId: refundIdFor(order.orderId), reason: "Cashfree cancelled this refund after failing to pay the customer back." });
            }
          }
        } catch (error) {
          summary.failed.push({ orderId: order.orderId, error: error instanceof Error ? error.message : String(error) });
        }
      },
    });
  summary.batches = unconfirmed.batches + refunds.batches;
  summary.budgetExhausted = unconfirmed.budgetExhausted || refunds.budgetExhausted;
  if (!summary.budgetExhausted) {
    try {
      const remainingMs = Math.max(2_000, budgetMs - (Date.now() - started));
      summary.invoices = await processPendingInvoices({ budgetMs: remainingMs });
    } catch {
      // Invoice recovery errors must not break payment reconciliation reporting.
    }
  }
  // One alert per run, so a backlog does not page someone once per order.
  if (newlyStuck.length) {
    await reportPaymentIncident({ kind: "stuck_orders", orderIds: newlyStuck, reason: `${newlyStuck.length} order(s) still open at Cashfree over an hour after checkout; check them in the Cashfree dashboard.` });
  }
  if (summary.failed.length) {
    await reportPaymentIncident({ kind: "reconciliation_failed", failures: summary.failed, reason: `${summary.failed.length} order(s) could not be reconciled this run.` });
  }
  return summary;
}
