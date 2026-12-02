import { NextResponse } from "next/server";
import { getInvoiceSignedUrl, getUserInvoiceDownload } from "@repo/live-classes";
import { requireAuth } from "@/lib/auth";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "TEACHER", "STUDENT", "ADMIN");
  if (auth.error) return auth.error;

  const limited = await rateLimitRedis(auth.user.sub, "teacher-invoices-download", { windowMs: 60_000, max: 30 });
  if (limited) {
    return NextResponse.json({ message: "Too many download requests. Please wait a moment." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ message: "Invalid invoice id." }, { status: 400 });
  }

  try {
    const urlMode = new URL(request.url).searchParams.get("mode") === "url";
    if (urlMode) {
      const signed = await getInvoiceSignedUrl(id, { userId: auth.user.sub, expiresInSeconds: 120 });
      if (signed.kind === "not_found") return NextResponse.json({ message: "Invoice not found." }, { status: 404 });
      if (signed.kind === "forbidden") return NextResponse.json({ message: "Forbidden." }, { status: 403 });
      if (signed.kind === "pdf_unavailable" || !signed.url) {
        return NextResponse.json({ message: "Invoice PDF is not available yet." }, { status: 404 });
      }
      return NextResponse.json(
        { url: signed.url, invoiceNumber: signed.invoiceNumber, expiresInSeconds: 120 },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const res = await getUserInvoiceDownload(id, auth.user.sub);
    if (res.kind === "not_found") return NextResponse.json({ message: "Invoice not found." }, { status: 404 });
    if (res.kind === "forbidden") return NextResponse.json({ message: "Forbidden." }, { status: 403 });
    if (res.kind === "pdf_unavailable") {
      return NextResponse.json({ message: "Invoice PDF is not ready yet. Please try again shortly." }, { status: 404 });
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
    requestLogger(request).error("failed to download teacher invoice", { error, invoiceId: id, userId: auth.user.sub });
    return NextResponse.json({ message: "Failed to download invoice." }, { status: 500 });
  }
}
