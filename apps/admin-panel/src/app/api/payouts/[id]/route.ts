import { NextResponse } from "next/server";
import { db, isTransientDbError } from "@repo/database";
import { canTransitionPayout, returnFailedPayout } from "@repo/live-classes";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditLog } from "@/lib/audit";
import { payoutStatusSchema, parseBody } from "@/lib/validators";
import { requestLogger } from "@repo/logger";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin(request, "payouts:manage");
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const body = await request.json().catch(() => null);

  const parsed = parseBody(payoutStatusSchema, body);
  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error }, { status: 400 });
  }

  try {
    // The status change, and the ledger entry it implies, commit together.
    // The row is locked first so two admins cannot both move the same payout.
    const outcome = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Payout" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const payout = await tx.payout.findUnique({ where: { id } });
      if (!payout) return { kind: "missing" as const };
      if (!canTransitionPayout(payout.status, parsed.data.status)) {
        return { kind: "illegal" as const, from: payout.status };
      }
      await tx.payout.update({
        where: { id },
        data: {
          status: parsed.data.status,
          // Keep the reference already recorded unless a new one is supplied.
          transactionRef: parsed.data.transactionRef ?? payout.transactionRef,
        },
      });
      // A payout that failed never reached the teacher: put it back on their
      // balance, once (and only if the ledger ever debited it).
      if (parsed.data.status === "FAILED" && payout.status !== "FAILED") {
        await returnFailedPayout(tx, payout);
      }
      return { kind: "ok" as const };
    });
    if (outcome.kind === "missing") {
      return NextResponse.json({ message: "Payout not found." }, { status: 404 });
    }
    if (outcome.kind === "illegal") {
      return NextResponse.json(
        { message: `A payout that is ${outcome.from} cannot be marked ${parsed.data.status}.` },
        { status: 409 }
      );
    }

    const h = request.headers;
    const ctx = {
      adminId: auth.admin.id,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
      userAgent: h.get("user-agent") ?? null,
    };

    await auditLog(
      ctx,
      parsed.data.status === "PAID" ? "MARK_PAYOUT_PAID" : "MARK_PAYOUT_FAILED",
      id,
      { payoutId: id, transactionRef: parsed.data.transactionRef ?? null }
    );

    return NextResponse.json({ ok: true, status: parsed.data.status });
  } catch (err) {
    requestLogger(request).error("PATCH /api/payouts/[id] error", { id, error: err });
    const status = isTransientDbError(err) ? 503 : 500;
    return NextResponse.json({ message: status === 503 ? "Service temporarily unavailable." : "Internal server error." }, { status });
  }
}
