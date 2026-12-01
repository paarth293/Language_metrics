import { NextRequest, NextResponse } from "next/server";
import { getInvoiceSignedUrl, getUserInvoiceDownload } from "@repo/live-classes";
import { requireMobileAuth } from "@/lib/auth-mobile";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMobileAuth(request, ["STUDENT"]);
  if (!auth.ok) return auth.response;

  const limited = await rateLimitRedis(auth.user.id, "v1-invoices-download", { windowMs: 60_000, max: 30 });
  if (limited) {
    return NextResponse.json({ message: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ message: "Invalid invoice id." }, { status: 400 });
  }

  try {
    if (request.nextUrl.searchParams.get("mode") === "url") {
      const signed = await getInvoiceSignedUrl(id, { userId: auth.user.id, expiresInSeconds: 120 });
      if (signed.kind === "not_found") return NextResponse.json({ message: "Invoice not found." }, { status: 404 });
      if (signed.kind === "forbidden") return NextResponse.json({ message: "Forbidden." }, { status: 403 });
      if (signed.kind === "pdf_unavailable" || !signed.url) {
        return NextResponse.json({ message: "Invoice PDF not ready yet." }, { status: 404 });
      }
      return NextResponse.json(
        { url: signed.url, invoiceNumber: signed.invoiceNumber, expiresInSeconds: 120 },
        { status: 200, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const res = await getUserInvoiceDownload(id, auth.user.id);
    if (res.kind === "not_found") return NextResponse.json({ message: "Invoice not found." }, { status: 404 });
    if (res.kind === "forbidden") return NextResponse.json({ message: "Forbidden." }, { status: 403 });
    if (res.kind === "pdf_unavailable") {
      return NextResponse.json({ message: "Invoice PDF not ready yet." }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(res.pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${res.filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    requestLogger(request).error("mobile invoice download failed", { error, invoiceId: id, userId: auth.user.id });
    return NextResponse.json({ message: "Failed to download invoice." }, { status: 500 });
  }
}
