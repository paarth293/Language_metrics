import { CashfreeError, ensureInvoiceForPayment, handleCashfreeWebhook, verifyCashfreeWebhook, webhookTimestampFresh } from "@repo/live-classes";
import { after, NextResponse } from "next/server";
import { requestLogger } from "@repo/logger";
import { withServerErrorAlerts } from "@repo/logger/ops-alert";

export const runtime = "nodejs";
export const maxDuration = 60;

function enqueueInvoice(paymentId: string | null | undefined) {
  if (!paymentId) return;
  try {
    after(() => void ensureInvoiceForPayment(paymentId));
  } catch {
    void ensureInvoiceForPayment(paymentId);
  }
}

// 5xx answers are counted for the repeated-5xx ops alert (#8e).
export const POST = withServerErrorAlerts("teacher-web webhooks/cashfree", async (req: Request) => {
  try {
    const signature = req.headers.get("x-webhook-signature");
    const timestamp = req.headers.get("x-webhook-timestamp");
    if (!signature || !timestamp) return NextResponse.json({ error: "Missing signature" }, { status: 400 });
    const raw = await req.text();
    if (!verifyCashfreeWebhook(raw, signature, timestamp)) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    // Signed but stale: a replay of a captured webhook (#37).
    if (!webhookTimestampFresh(timestamp)) return NextResponse.json({ error: "Webhook timestamp is too old" }, { status: 400 });
    const res = await handleCashfreeWebhook(JSON.parse(raw));
    enqueueInvoice(res?.paymentId);
    return NextResponse.json(res?.flagged ? { success: true, flagged: res.flagged } : { success: true });
  } catch (error) {
    if (error instanceof CashfreeError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    requestLogger(req).error("cashfree webhook failed", { error });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
});
