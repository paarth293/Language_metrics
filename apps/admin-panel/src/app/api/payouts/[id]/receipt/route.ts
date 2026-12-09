import { loadPayoutReceipt, PayoutReceiptError } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An admin downloads the receipt of any paid payout. The file comes from private storage through this authenticated route only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAdmin(request, "payouts:manage");
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ message: "Receipt not found." }, { status: 404 });
  const rl = await rateLimit(`payout-receipt:${auth.admin.id}`, { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ message: "Too many requests." }, { status: 429 });
  try {
    const file = await loadPayoutReceipt(id);
    return new Response(new Uint8Array(file.content), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof PayoutReceiptError) {
      return NextResponse.json({ message: err.code === "NOT_PAID" ? "A receipt exists only for a paid payout." : "Receipt not found." }, { status: 404 });
    }
    requestLogger(request).error("GET /api/payouts/[id]/receipt error", { id, error: err });
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
