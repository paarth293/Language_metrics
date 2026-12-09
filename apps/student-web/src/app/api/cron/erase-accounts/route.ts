/**
 * GET /api/cron/erase-accounts
 *
 * Erases student accounts whose deletion grace period is over (audit item
 * #13): personal data is wiped, financial records are kept. What exactly is
 * erased is documented in packages/live-classes/src/account-erasure.ts.
 *
 * Triggered daily by apps/student-web/vercel.json crons, which sends
 * `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set on the
 * deployment. Runs under a cron lock, so overlapping triggers do nothing.
 */
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { type CronRun, type ErasureRun, eraseDueAccounts, withCronLock } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { reportOpsAlert } from "@repo/logger/ops-alert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The sweep stops starting batches after 45 s (SWEEP_BUDGET_MS), inside this limit. */
export const maxDuration = 60;

/** Constant-time bearer check; both sides hashed so lengths never leak. */
function isAuthorised(request: NextRequest, secret: string): boolean {
  const a = createHash("sha256").update(request.headers.get("authorization") ?? "").digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    requestLogger(request).error("[erase-accounts] CRON_SECRET is not set — refusing to run.");
    await reportOpsAlert("cron_failed", { scope: "erase-accounts", reason: "CRON_SECRET is not set, so account erasure cannot run." });
    return NextResponse.json({ message: "Endpoint misconfigured." }, { status: 500 });
  }
  if (!isAuthorised(request, secret)) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  let run: CronRun<ErasureRun>;
  try {
    run = await withCronLock("erase-accounts", () => eraseDueAccounts());
  } catch (error) {
    requestLogger(request).error("[erase-accounts] run failed", { error });
    await reportOpsAlert("cron_failed", { scope: "erase-accounts", reason: "The account erasure run threw.", error });
    return NextResponse.json({ message: "Cron run failed." }, { status: 500 });
  }
  if (!run.ran) return NextResponse.json({ skipped: "locked" }, { status: 200 });

  if (run.result.failed > 0) {
    // Deletion is a legal promise to the user: a failure must reach a person.
    await reportOpsAlert("cron_failed", {
      scope: "erase-accounts",
      reason: `${run.result.failed} account(s) could not be erased; they are retried tomorrow.`,
    });
  }
  return NextResponse.json(run.result, { status: 200 });
}
