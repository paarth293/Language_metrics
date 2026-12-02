/**
 * What each verified Cashfree webhook does to our records.
 *
 * Every write is conditional on the order's current status, so events can
 * arrive late, twice or out of order without moving an order backwards: a
 * failure event never touches a PAID order, and a refund only applies to an
 * order that was actually paid.
 */
import { db } from "@repo/database";
import { parseCashfreeWebhook } from "./cashfree";
import { flagPaymentForReview, isPermanentPaymentError, reportPaymentIncident } from "./payment-incidents";
import { transitionOrder } from "./payment-order-status";
import { completeRefund } from "./payment-refunds";
import { settleGatewayPayment } from "./payment-reconciliation";

export async function handleCashfreeWebhook(payload: unknown): Promise<{ flagged?: boolean; paymentId?: string | null }> {
  const event = parseCashfreeWebhook(payload);

  switch (event.kind) {
    case "payment_success": {
      try {
        const paymentId = await settleGatewayPayment(event.payment);
        return { paymentId };
      } catch (error) {
        // Cashfree has the money; bouncing a permanent failure would make it
        // give up and the payment would vanish. Keep it for a human instead.
        if (!isPermanentPaymentError(error)) throw error;
        await flagPaymentForReview(event.payment, error.message);
        return { flagged: true };
      }
    }

    case "payment_failed": {
      // The order stays payable: a retry on the same order can still succeed.
      await transitionOrder(db, { orderId: event.payment.order_id }, "FAILED", {}, ["CREATED"]);
      return {};
    }

    case "refund": {
      // Our own refund (admin-initiated, order REFUND_PENDING) just completes.
      if (event.status === "SUCCESS" && (await completeRefund(event.orderId, event.refundId))) return {};
      if (event.status === "SUCCESS") {
        // Refunded outside the app, e.g. from the Cashfree dashboard.
        await transitionOrder(db, { orderId: event.orderId }, "REFUNDED");
        await reportPaymentIncident({
          kind: "refund_processed", orderId: event.orderId, refundId: event.refundId, amountInr: event.amountInr,
          reason: "Cashfree refunded this order; reverse the coins or recording unlock if that was not already done.",
        });
      } else if (event.status === "CANCELLED") {
        await db.payment.updateMany({ where: { gatewayPaymentId: `refund:${event.refundId}` }, data: { status: "FAILED" } });
        await reportPaymentIncident({
          kind: "refund_failed", orderId: event.orderId, refundId: event.refundId, amountInr: event.amountInr,
          reason: "Cashfree cancelled this refund after failing to pay the customer back.",
        });
      }
      return {};
    }

    case "dispute": {
      await reportPaymentIncident({
        kind: "dispute", event: event.type, orderId: event.orderId ?? undefined, disputeId: event.disputeId,
        disputeType: event.disputeType, amountInr: event.amountInr, disputeStatus: event.status, respondBy: event.respondBy,
        reason: "Respond in the Cashfree dashboard before the respond-by date.",
      });
      return {};
    }

    case "ignored":
      return {};
  }
}
