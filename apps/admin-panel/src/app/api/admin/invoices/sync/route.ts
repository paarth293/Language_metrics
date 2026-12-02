import { NextResponse } from "next/server";
import { ensureInvoiceForPayment, processPendingInvoices } from "@repo/live-classes";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditLog } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function checkSameOriginHeader(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!checkSameOriginHeader(request)) {
    return NextResponse.json({ message: "Forbidden." }, { status: 403 });
  }

  const auth = await requireApiAdmin(request, "invoices:manage");
  if (!auth.ok) return auth.response;

  const rl = await rateLimit(`invoice-sync:${auth.admin.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ message: "Too many sync requests." }, { status: 429 });
  }

  try {
    const body = (await request.json().catch(() => null)) as { paymentId?: unknown } | null;
    if (body && typeof body.paymentId === "string" && body.paymentId.trim()) {
      const result = await ensureInvoiceForPayment(body.paymentId.trim());
      if (result.status === "skipped") {
        return NextResponse.json({ message: `Invoice skipped: ${result.reason}`, result }, { status: 409 });
      }
      if (result.status === "failed") {
        return NextResponse.json({ message: result.error, result }, { status: 500 });
      }
      await auditLog(
        {
          adminId: auth.admin.id,
          ip: request.headers.get("x-forwarded-for"),
          userAgent: request.headers.get("user-agent"),
        },
        "INVOICE_GENERATED",
        result.invoiceId,
        { targetType: "Invoice", paymentId: body.paymentId.trim(), invoiceNumber: result.invoiceNumber },
      );
      return NextResponse.json(result);
    }

    const summary = await processPendingInvoices({ limit: 25, budgetMs: 20_000 });
    await auditLog(
      {
        adminId: auth.admin.id,
        ip: request.headers.get("x-forwarded-for"),
        userAgent: request.headers.get("user-agent"),
      },
      "INVOICE_BATCH_SYNCED",
      "pending-invoices",
      summary,
    );
    return NextResponse.json(summary);
  } catch (error) {
    requestLogger(request).error("admin invoice sync failed", { error, adminId: auth.admin.id });
    return NextResponse.json({ message: "Failed to process pending invoices." }, { status: 500 });
  }
}
