import { after, NextResponse } from "next/server";
import { CashfreeError, PaymentError, ensureInvoiceForPayment, verifyCoinPayment } from "@repo/live-classes";
import { requireAuth } from "@/lib/auth";
import { requestLogger } from "@repo/logger";
import { withServerErrorAlerts } from "@repo/logger/ops-alert";

export const runtime = "nodejs";
export const maxDuration = 60;

function enqueueInvoice(paymentId: string | null | undefined) {
  if (!paymentId) return;
  try {
    after(() => ensureInvoiceForPayment(paymentId));
  } catch {
    void ensureInvoiceForPayment(paymentId);
  }
}

// 5xx answers are counted for the repeated-5xx ops alert (#8e).
export const POST = withServerErrorAlerts("teacher-web payments/verify-payment", async (req: Request) => {
  try {
    const auth = await requireAuth(req, "STUDENT");
    if (auth.error) return auth.error;
    // Cashfree is the source of truth; the browser only says which order to check.
    // A body of `null` or a bare number is valid JSON but has no orderId to read.
    // Destructuring it threw a TypeError, which came out as a 500 and counted as
    // a server failure in the ops alert; verifyCoinPayment answers it with a 400.
    const body: unknown = await req.json();
    const orderId = body && typeof body === "object" ? (body as { orderId?: unknown }).orderId : undefined;
    const res = await verifyCoinPayment(auth.user.sub, orderId);
    enqueueInvoice(res?.paymentId);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof PaymentError || error instanceof CashfreeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    requestLogger(req).error("payment verification failed", { error });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
});
