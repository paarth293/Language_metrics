import { NextRequest, NextResponse } from "next/server";
import { getUserInvoices } from "@repo/live-classes";
import { requireMobileAuth } from "@/lib/auth-mobile";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireMobileAuth(request, ["STUDENT"]);
  if (!auth.ok) return auth.response;

  const limited = await rateLimitRedis(auth.user.id, "v1-invoices-list", { windowMs: 60_000, max: 60 });
  if (limited) {
    return NextResponse.json({ message: "Too many requests." }, { status: 429 });
  }

  try {
    const invoices = await getUserInvoices(auth.user.id);
    return NextResponse.json({ invoices }, { status: 200 });
  } catch (error) {
    requestLogger(request).error("mobile invoices list failed", { error, userId: auth.user.id });
    return NextResponse.json({ message: "Failed to retrieve invoices." }, { status: 500 });
  }
}
