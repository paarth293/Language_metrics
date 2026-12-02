/**
 * GET /api/admin/live/costs — month-to-date LiveKit spend.
 *
 * Everything the cost page renders: usage against allowances, marginal cost,
 * budget verdict, remaining free class-minutes and a daily series.
 */
import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/api-auth";
import { getCostReport } from "@repo/live-classes";
import { estimateSessionCost } from "@repo/livekit";
import { isTransientDbError } from "@repo/database";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiAdmin(request, "analytics:view");
  if (!auth.ok) return auth.response;

  try {
    const report = await getCostReport();

    const perClass = (["audio-only", "low", "standard", "high"] as const).map((profile) =>
      estimateSessionCost({ durationMinutes: 60, participants: 2, profile, marginal: true })
    );

    return NextResponse.json(
      { ...report, perClass },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    requestLogger(request).error("GET /api/admin/live/costs error", { error: err });
    const status = isTransientDbError(err) ? 503 : 500;
    return NextResponse.json({ message: status === 503 ? "Service temporarily unavailable." : "Internal server error." }, { status });
  }
}
