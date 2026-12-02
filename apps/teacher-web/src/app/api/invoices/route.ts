import { NextResponse } from "next/server";
import { getUserInvoices } from "@repo/live-classes";
import { requireAuth } from "@/lib/auth";
import { rateLimitRedis } from "@/lib/rate-limit";
import { requestLogger } from "@repo/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER", "STUDENT", "ADMIN");
  if (auth.error) return auth.error;

  const limited = await rateLimitRedis(auth.user.sub, "teacher-invoices-list", { windowMs: 60_000, max: 60 });
  if (limited) {
    return NextResponse.json({ message: "Too many requests. Please wait a moment." }, { status: 429 });
  }

  try {
    const invoices = await getUserInvoices(auth.user.sub);
    return NextResponse.json({ invoices });
  } catch (error) {
    requestLogger(request).error("failed to list teacher invoices", { error, userId: auth.user.sub });
    return NextResponse.json({ message: "Failed to load invoices." }, { status: 500 });
  }
}
