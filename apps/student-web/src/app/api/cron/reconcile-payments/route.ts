/**
 * GET /api/cron/reconcile-payments
 *
 * Safety net for lost payment confirmations. If a student closes the tab
 * before checkout verifies and the Cashfree webhook never lands, the money is
 * taken and the order sits at CREATED. This sweep asks Cashfree about every
 * such order and settles, expires or reports it.
 *
 * Triggered from .github/workflows/reconcile-payments.yml every 10 minutes
 * (primary) and apps/student-web/vercel.json daily (fallback), both with
 * `Authorization: Bearer <CRON_SECRET>`. Served by student-web only;
 * teacher-web's copy answers 410.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { type CronRun, reconcilePaymentOrders, withCronLock } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { reportOpsAlert } from "@repo/logger/ops-alert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The sweep stops starting batches after 45 s (SWEEP_BUDGET_MS), inside this limit. */
export const maxDuration = 60;

/** Hash both sides so timingSafeEqual compares equal-length buffers. */
function isAuthorised(request: NextRequest, secret: string): boolean {
  const provided = request.headers.get("authorization") ?? "";
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    requestLogger(request).error("[reconcile-payments] CRON_SECRET is not set — refusing to run. Set it on the deployment.");
    await reportOpsAlert("cron_failed", { scope: "reconcile-payments", reason: "CRON_SECRET is not set, so the sweep cannot run." });
    return NextResponse.json({ message: "Endpoint misconfigured." }, { status: 500 });
  }
  if (!isAuthorised(request, secret)) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  // Another run (GitHub, Vercel cron, another deployment) is already sweeping.
  let run: CronRun<Awaited<ReturnType<typeof reconcilePaymentOrders>>>;
  try {
    run = await withCronLock("reconcile-payments", () => reconcilePaymentOrders());
  } catch (error) {
    requestLogger(request).error("[reconcile-payments] sweep failed", { error });
    await reportOpsAlert("cron_failed", { scope: "reconcile-payments", reason: "The payment sweep threw.", error });
    return NextResponse.json({ message: "Cron run failed." }, { status: 500 });
  }
  if (!run.ran) return NextResponse.json({ skipped: "locked" }, { status: 200 });
  const summary = run.result;
  if (summary.failed.length > 0 || summary.stuck.length > 0) {
    requestLogger(request).error("[reconcile-payments] orders need attention", { failed: summary.failed, stuck: summary.stuck });
    // A stuck or failed order can mean a student was charged with no coins:
    // a log line alone reaches nobody, so this pages a person like the other crons.
    await reportOpsAlert("cron_failed", {
      scope: "reconcile-payments",
      reason: `${summary.failed.length} order(s) failed and ${summary.stuck.length} are stuck.`,
      failed: summary.failed.map((f) => f.orderId),
      stuck: summary.stuck,
    });
  }
  return NextResponse.json(summary, { status: 200 });
}
