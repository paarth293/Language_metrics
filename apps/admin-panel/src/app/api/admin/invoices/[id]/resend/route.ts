import { NextResponse } from "next/server";
import { retryInvoiceById } from "@repo/live-classes";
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

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checkSameOriginHeader(request)) {
    return NextResponse.json({ message: "Forbidden." }, { status: 403 });
  }

  const auth = await requireApiAdmin(request, "invoices:manage");
  if (!auth.ok) return auth.response;

  const rl = await rateLimit(`invoice-resend:${auth.admin.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ message: "Too many resend attempts." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ message: "Invalid invoice id." }, { status: 400 });
  }

  try {
    const result = await retryInvoiceById(id, { forceResendEmail: true });
    if (result.status === "failed") {
      const status = result.error === "Invoice not found" ? 404 : 500;
      return NextResponse.json({ message: result.error, result }, { status });
    }
    if (result.status === "skipped") {
      return NextResponse.json({ message: `Invoice retry skipped: ${result.reason}`, result }, { status: 409 });
    }

    await auditLog(
      {
        adminId: auth.admin.id,
        ip: request.headers.get("x-forwarded-for"),
        userAgent: request.headers.get("user-agent"),
      },
      "INVOICE_EMAIL_RESENT",
      id,
      {
        targetType: "Invoice",
        invoiceNumber: result.invoiceNumber,
        invoiceStatus: result.invoiceStatus,
        emailStatus: result.emailStatus,
        ...(result.emailError ? { emailError: result.emailError } : {}),
      },
    );

    return NextResponse.json(result);
  } catch (error) {
    requestLogger(request).error("admin invoice resend failed", { error, invoiceId: id, adminId: auth.admin.id });
    return NextResponse.json({ message: "Failed to resend invoice email." }, { status: 500 });
  }
}
