import { NextResponse } from "next/server";
import { loadPayoutReceiptForTeacher, PayoutReceiptError } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { requireAuth } from "@/lib/auth";
import { rateLimitRedis } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/teachers/payouts/[id]/receipt
 * The receipt PDF of one of the signed-in teacher's own paid payouts. Someone
 * else's payout answers exactly like one that does not exist.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  const limited = await rateLimitRedis(auth.user.sub, "teacher-payout-receipt", { windowMs: 60_000, max: 30 });
  if (limited) return NextResponse.json({ message: "Too many download requests. Please wait a moment." }, { status: 429 });

  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ message: "Receipt not found." }, { status: 404 });

  try {
    const file = await loadPayoutReceiptForTeacher(auth.user.sub, id);
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof PayoutReceiptError) {
      return NextResponse.json({ message: "Receipt not found." }, { status: 404 });
    }
    requestLogger(request).error("failed to download payout receipt", { error: err, payoutId: id, userId: auth.user.sub });
    return NextResponse.json({ message: "Could not download the receipt right now." }, { status: 500 });
  }
}
