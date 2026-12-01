import { NextResponse } from "next/server";
import { ensureInvoiceForPayment } from "@repo/live-classes";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditLog } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

// Segment matches sibling `payments/[orderId]/refund` because Next.js App Router
// forbids different dynamic slug names under the same parent directory. The
// parameter value is the Payment UUID (`id`).
export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  if (!checkSameOriginHeader(request)) {
    return NextResponse.json({ message: "Forbidden." }, { status: 403 });
  }

  const auth = await requireApiAdmin(request, "invoices:manage");
  if (!auth.ok) return auth.response;

  const rl = await rateLimit(`payment-invoice:${auth.admin.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ message: "Too many invoice generation requests." }, { status: 429 });
  }

  const { orderId: id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ message: "Invalid payment id." }, { status: 400 });
  }

  try {
    const result = await ensureInvoiceForPayment(id);
    if (result.status === "skipped") {
      const status = result.reason === "payment_not_found" ? 404 : 409;
      return NextResponse.json({ message: `Invoice skipped: ${result.reason}`, result }, { status });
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
      {
        targetType: "Invoice",
        paymentId: id,
        invoiceNumber: result.invoiceNumber,
        invoiceStatus: result.invoiceStatus,
        emailStatus: result.emailStatus,
      },
    );

    return NextResponse.json(result);
  } catch (error) {
    requestLogger(request).error("admin generate invoice failed", { error, paymentId: id, adminId: auth.admin.id });
    return NextResponse.json({ message: "Failed to generate invoice." }, { status: 500 });
  }
}
