import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getTeacherEarningsReport, parseEarningsQuery } from "@repo/live-classes";

/**
 * GET /api/teachers/earnings/history
 *   ?range=all|today|week|month|prev_month|custom   (custom needs from & to, ISO)
 *   &view=all|completed|upcoming|pending|available|paid
 *   &tz=<minutes east of UTC>  &limit=1..100  &before=<iso>&beforeId=<uuid>
 *
 * Ledger-backed history for the signed-in teacher, with totals computed over
 * exactly the rows the filters select. The teacher is always the one in the
 * verified token: there is no teacher id parameter to tamper with, so one
 * teacher cannot read another's earnings by changing a URL.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  const parsed = parseEarningsQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ message: parsed.error }, { status: 400 });

  try {
    const report = await getTeacherEarningsReport(auth.user.sub, parsed.query);
    return NextResponse.json(report, { status: 200 });
  } catch (err) {
    console.error("GET /api/teachers/earnings/history error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
