/**
 * GET /api/cron/reconcile-sessions
 *
 * Safety net for lost webhooks. A deploy mid-class, a cold start that times
 * out, or a LiveKit incident can swallow `room_finished` — and when that
 * happens a student's coins stay held forever and nobody finds out until they
 * write in. This sweeps any class past its grace window and settles it from
 * whatever presence data did arrive.
 *
 * Triggered from two places:
 *   - .github/workflows/reconcile-sessions.yml — every 10 minutes (primary)
 *   - apps/student-web/vercel.json crons — daily (fallback; Hobby forbids
 *     sub-daily schedules)
 *
 * Served by student-web only; teacher-web's copy answers 410.
 *
 * Both send `Authorization: Bearer <CRON_SECRET>`. Vercel adds that header
 * automatically when CRON_SECRET is set as an environment variable on the
 * deployment, so the same check covers both callers.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { type CronRun, reconcileStaleSessions, sweepLapsedReservations, withCronLock } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { reportOpsAlert } from "@repo/logger/ops-alert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The sweep stops starting batches after 45 s (SWEEP_BUDGET_MS), inside this limit. */
export const maxDuration = 60;

/**
 * Constant-time comparison of the Authorization header against the expected
 * bearer token.
 *
 * Both sides are hashed first so `timingSafeEqual` always receives buffers of
 * equal length — it throws otherwise, and a length check before comparing
 * would leak the secret's length.
 */
function isAuthorised(request: NextRequest, secret: string): boolean {
  const provided = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;

  // Fail closed. Previously a missing CRON_SECRET skipped the check entirely,
  // which left settlement publicly triggerable on any deployment that forgot
  // to set it — the one configuration where you least want an open endpoint.
  if (!secret) {
    requestLogger(request).error("[reconcile] CRON_SECRET is not set — refusing to run. Set it on the deployment.");
    await reportOpsAlert("cron_failed", { scope: "reconcile-sessions", reason: "CRON_SECRET is not set, so the sweep cannot run." });
    return NextResponse.json(
      { message: "Endpoint misconfigured." },
      { status: 500 }
    );
  }

  if (!isAuthorised(request, secret)) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  // Another run (GitHub, Vercel cron, another deployment) is already sweeping.
  let run: CronRun<Awaited<ReturnType<typeof reconcileStaleSessions>>>;
  try {
    run = await withCronLock("reconcile-sessions", () => reconcileStaleSessions());
  } catch (error) {
    requestLogger(request).error("[reconcile] sweep failed", { error });
    await reportOpsAlert("cron_failed", { scope: "reconcile-sessions", reason: "The session sweep threw.", error });
    return NextResponse.json({ message: "Cron run failed." }, { status: 500 });
  }
  if (!run.ran) return NextResponse.json({ skipped: "locked" }, { status: 200 });
  const summary = run.result;

  // Housekeeping on the same cadence: mark temporary slot holds that ran out
  // of time as expired. Correctness never depends on this (a lapsed hold is
  // ignored by the availability engine and cleared before any new reservation
  // is written); it keeps the ledger and the teacher's calendar tidy.
  try {
    const expired = await sweepLapsedReservations();
    if (expired > 0) requestLogger(request).info("[reconcile] expired lapsed slot holds", { expired });
  } catch (error) {
    requestLogger(request).error("[reconcile] hold sweep failed", { error });
  }
  if (summary.failed.length > 0) {
    requestLogger(request).error("[reconcile] some sessions failed to settle", { detail: summary.failed });
    await reportOpsAlert("cron_failed", {
      scope: "reconcile-sessions",
      reason: `${summary.failed.length} session(s) failed to settle.`,
      failed: summary.failed,
    });
  }
  return NextResponse.json(summary, { status: 200 });
}
