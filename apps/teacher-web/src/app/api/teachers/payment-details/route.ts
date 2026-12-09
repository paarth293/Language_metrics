import { NextResponse } from "next/server";
import { getPaymentDetailsView, PaymentDetailsError, submitPaymentDetails, validatePaymentDetails } from "@repo/live-classes";
import { requestLogger } from "@repo/logger";
import { requireAuth } from "@/lib/auth";
import { rateLimitRedis } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/teachers/payment-details
 * The signed-in teacher's own bank/UPI details, masked: a full account number
 * or UPI id is never sent back to the browser, not even to its owner.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;
  try {
    const view = await getPaymentDetailsView(auth.user.sub);
    return NextResponse.json({ details: view }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    requestLogger(request).error("GET /api/teachers/payment-details failed", { error: err });
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}

/**
 * PUT /api/teachers/payment-details
 * Save the teacher's details. The teacher id comes from the session, never the
 * body. Any real change goes back to "awaiting verification" and blocks new
 * payouts until an admin approves it; format checks here are not proof of
 * ownership. No PIN, OTP or password is accepted or stored.
 */
export async function PUT(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return NextResponse.json({ message: "Send JSON." }, { status: 415 });
  }
  const limited = await rateLimitRedis(auth.user.sub, "payment-details-save", { windowMs: 60 * 60_000, max: 10 });
  if (limited) {
    return NextResponse.json({ message: "Too many changes. Please try again later." }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const checked = validatePaymentDetails(body);
  if (!checked.ok) {
    return NextResponse.json({ message: "Please correct the highlighted fields.", errors: checked.errors }, { status: 422 });
  }

  try {
    const { view, changed } = await submitPaymentDetails(auth.user.sub, checked.data);
    return NextResponse.json({ details: view, changed }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof PaymentDetailsError) {
      const status = err.code === "NOT_CONFIGURED" ? 503 : err.code === "TEACHER_NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ message: err.message }, { status });
    }
    requestLogger(request).error("PUT /api/teachers/payment-details failed", { error: err });
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
