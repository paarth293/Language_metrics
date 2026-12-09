/**
 * GET /api/cron/financial-emails
 *
 * Sends the payout and payment-details emails that did not go out the first
 * time (a mail provider outage, a timeout). Each email is written to an outbox
 * in the same transaction as the event that caused it and is tried again here
 * with backoff, up to a limit, so a failed send never loses the notice and
 * never touches the payout itself. Safe to run as often as you like: rows are
 * claimed before sending, so two runs cannot send the same email twice.
 *
 * Same authentication as the other crons: `Authorization: Bearer <CRON_SECRET>`,
 * failing closed when the secret is not set.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { drainFinancialEmails, loadPayoutReceipt, withCronLock } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { reportOpsAlert } from "@repo/logger/ops-alert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isAuthorised(request: NextRequest, secret: string): boolean {
  const a = createHash("sha256").update(request.headers.get("authorization") ?? "").digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    requestLogger(request).error("[financial-emails] CRON_SECRET is not set; refusing to run.");
    await reportOpsAlert("cron_failed", { scope: "financial-emails", reason: "CRON_SECRET is not set, so the email retry cannot run." });
    return NextResponse.json({ message: "Endpoint misconfigured." }, { status: 500 });
  }
  if (!isAuthorised(request, secret)) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  try {
    const run = await withCronLock("financial-emails", () => drainFinancialEmails({ limit: 100, loadReceipt: loadPayoutReceipt }));
    if (!run.ran) return NextResponse.json({ skipped: "locked" }, { status: 200 });
    return NextResponse.json({ ok: true, ...run.result }, { status: 200 });
  } catch (error) {
    requestLogger(request).error("[financial-emails] run failed", { error });
    await reportOpsAlert("cron_failed", { scope: "financial-emails", reason: "The financial email retry threw.", error });
    return NextResponse.json({ message: "Cron run failed." }, { status: 500 });
  }
}
