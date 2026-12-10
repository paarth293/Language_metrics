import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { compareOtp } from "@/lib/otp";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, authUnavailable, enforceLimits } from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { clientIp } from "@/lib/client-ip";
import { MAX_EMAIL_LENGTH } from "@/features/auth/validators/auth";
import {
  exchangeCodeForProof,
  registrationCodeContext,
  takeCodeAttempt,
} from "@/lib/registration-verification";
import { requestLogger } from "@repo/logger";

const NO_PENDING_CODE = "No pending verification for this email. Please request a new code.";

/**
 * POST /api/auth/verify-registration-otp
 * Body: { email, otp }
 *
 * Checks a pre-registration code. Each code allows a limited number of guesses,
 * counted atomically before comparing. The correct code is consumed and
 * exchanged for a one-time `verificationToken`, which registration requires.
 */
export async function POST(request: NextRequest) {
  try {
    if (exceedsMaxBodySize(request)) {
      return NextResponse.json({ message: "Request body too large." }, { status: 413 });
    }

    const limited = await enforceLimits(
      [authLimits.otpVerifyIp(clientIp(request))],
      "Too many verification attempts from this network. Please try again in a few minutes."
    );
    if (limited) return limited;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
    }

    const { email, otp } = (body ?? {}) as { email?: string; otp?: string };

    if (!email || typeof email !== "string" || email.length > MAX_EMAIL_LENGTH) {
      return NextResponse.json({ message: "Email is required." }, { status: 400 });
    }
    if (!otp || typeof otp !== "string" || !/^\d{6}$/.test(otp)) {
      return NextResponse.json({ message: "A valid 6-digit code is required." }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();

    const attempt = await takeCodeAttempt(normalizedEmail);
    if (attempt.status === "missing") {
      return NextResponse.json({ message: NO_PENDING_CODE }, { status: 400 });
    }
    if (attempt.status === "exhausted") {
      return NextResponse.json(
        { message: "Too many incorrect attempts. Please request a new code." },
        { status: 429 }
      );
    }

    if (!(await compareOtp(otp, attempt.codeHash, registrationCodeContext(normalizedEmail)))) {
      return NextResponse.json({ message: "Incorrect code." }, { status: 400 });
    }

    const verificationToken = await exchangeCodeForProof(normalizedEmail, attempt.codeHash);
    if (!verificationToken) {
      return NextResponse.json({ message: NO_PENDING_CODE }, { status: 400 });
    }

    return NextResponse.json(
      { success: true, message: "Email verified successfully.", verificationToken },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return authUnavailable();
    requestLogger(request).error("[verify-registration-otp] Unhandled error", { error: err });
    return NextResponse.json(
      { message: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
