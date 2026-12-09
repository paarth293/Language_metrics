import { NextResponse } from "next/server";
import { isTransientDbError } from "@repo/database";
import { cancelPayout, confirmPayoutPaid, failPayout, markPayoutProcessing, PayoutError, type PayoutErrorCode } from "@repo/live-classes";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditLog } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { payoutActionSchema, parseBody } from "@/lib/validators";
import { requestLogger } from "@repo/logger";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_FOR: Partial<Record<PayoutErrorCode, number>> = {
  PAYOUT_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
  DUPLICATE_UTR: 409,
  ALREADY_PAID_WITH_DIFFERENT_UTR: 409,
  INVALID_UTR: 400,
  INVALID_REASON: 400,
  INVALID_PAID_DATE: 400,
};

/**
 * Move a payout along its lifecycle. Everything that matters (legal
 * transitions, the UTR rules, releasing a reservation exactly once, the
 * receipt and the emails) lives in the payout workflow; this route only
 * authenticates, rate limits, validates the request shape and records the audit.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAdmin(request, "payouts:manage");
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ message: "Payout not found." }, { status: 404 });

  const rl = await rateLimit(`payout-patch:${auth.admin.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ message: "Too many requests." }, { status: 429, headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) } });
  }

  const body = await request.json().catch(() => null);
  const parsed = parseBody(payoutActionSchema, body);
  if (!parsed.success) return NextResponse.json({ message: parsed.error }, { status: 400 });
  const req = parsed.data;
  const adminId = auth.admin.id;

  try {
    let status: string;
    let replayed = false;
    let detail: Record<string, unknown> = { payoutId: id };
    let eventName: string;

    switch (req.action) {
      case "processing": {
        const p = await markPayoutProcessing({ payoutId: id, adminId });
        status = p.status;
        eventName = "PAYOUT_PROCESSING";
        break;
      }
      case "paid": {
        const r = await confirmPayoutPaid({ payoutId: id, adminId, utr: req.utr, paidAt: req.paidAt ? new Date(req.paidAt) : undefined });
        status = r.payout.status;
        replayed = r.replayed;
        eventName = "PAYOUT_CONFIRMED_PAID";
        detail = { ...detail, amount: r.payout.amount, utr: r.payout.transactionRef, receipt: r.payout.receiptNumber };
        break;
      }
      case "failed": {
        const r = await failPayout({ payoutId: id, adminId, reason: req.reason });
        status = r.payout.status;
        replayed = r.replayed;
        eventName = "PAYOUT_FAILED";
        detail = { ...detail, reason: req.reason };
        break;
      }
      case "cancelled": {
        const r = await cancelPayout({ payoutId: id, adminId, reason: req.reason });
        status = r.payout.status;
        replayed = r.replayed;
        eventName = "PAYOUT_CANCELLED";
        detail = { ...detail, reason: req.reason };
        break;
      }
    }

    if (!replayed) {
      const h = request.headers;
      await auditLog(
        { adminId, ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null, userAgent: h.get("user-agent") ?? null },
        eventName,
        id,
        detail
      );
    }
    return NextResponse.json({ ok: true, status, replayed });
  } catch (err) {
    if (err instanceof PayoutError) {
      return NextResponse.json({ message: err.message, code: err.code }, { status: STATUS_FOR[err.code] ?? 400 });
    }
    requestLogger(request).error("PATCH /api/payouts/[id] error", { id, error: err });
    const status = isTransientDbError(err) ? 503 : 500;
    return NextResponse.json({ message: status === 503 ? "Service temporarily unavailable." : "Internal server error." }, { status });
  }
}
