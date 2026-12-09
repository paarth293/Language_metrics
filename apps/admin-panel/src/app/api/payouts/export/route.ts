import { getPayoutReport, payoutsToCsv, type PayoutReportRow } from "@repo/live-classes";
import { isTransientDbError } from "@repo/database";
import { requestLogger } from "@repo/logger";
import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditLog } from "@/lib/audit";
import { parsePayoutFilters } from "@/lib/payout-filters";
import { rateLimit } from "@/lib/rate-limit";

const MAX_ROWS = 10_000;
const PAGE = 500;

/** CSV of the payouts a filter selects: the same filters, rows and numbers as the payouts page. */
export async function GET(request: Request) {
  const auth = await requireApiAdmin(request, "payouts:manage");
  if (!auth.ok) return auth.response;
  const rl = await rateLimit(`payout-export:${auth.admin.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ message: "Too many requests." }, { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } });

  const url = new URL(request.url);
  const { filters, errors } = parsePayoutFilters(Object.fromEntries(url.searchParams));
  if (errors.length) return NextResponse.json({ message: errors.join(" ") }, { status: 400 });

  try {
    const rows: PayoutReportRow[] = [];
    let total = 0;
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
      const page = await getPayoutReport({ ...filters, limit: PAGE, offset });
      total = page.total;
      rows.push(...page.rows);
      if (rows.length >= total) break;
    }
    const h = request.headers;
    await auditLog(
      { adminId: auth.admin.id, ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null, userAgent: h.get("user-agent") ?? null },
      "PAYOUTS_EXPORTED",
      "payouts",
      { rows: rows.length, truncated: total > rows.length, filters: Object.fromEntries(url.searchParams) }
    );
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(payoutsToCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="teacher-payouts-${stamp}.csv"`,
        "Cache-Control": "private, no-store",
        ...(total > rows.length ? { "X-Export-Truncated": "true" } : {}),
      },
    });
  } catch (err) {
    requestLogger(request).error("GET /api/payouts/export error", { error: err });
    return NextResponse.json({ message: isTransientDbError(err) ? "Service temporarily unavailable." : "Internal server error." }, { status: isTransientDbError(err) ? 503 : 500 });
  }
}
