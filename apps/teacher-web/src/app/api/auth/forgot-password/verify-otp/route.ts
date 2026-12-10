import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { compareOtp, passwordResetContext } from "@/lib/otp";
import { signResetSessionToken } from "@/lib/tokens";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, enforceLimits } from "@/lib/auth-limits";
import { clientIp } from "@/lib/client-ip";
import { MAX_EMAIL_LENGTH } from "@/features/auth/validators/auth";
import { requestLogger } from "@repo/logger";

export async function POST(request: Request) {
  try {
    // Body size guard
    if (exceedsMaxBodySize(request)) {
      return NextResponse.json({ message: "Request body too large." }, { status: 413 });
    }

    const limited = await enforceLimits(
      [authLimits.otpVerifyIp(clientIp(request))],
      "Too many attempts. Please wait and try again."
    );
    if (limited) return limited;

    const body = await request.json();
    const { email, otp } = body;

    if (!email || !otp || typeof email !== "string" || typeof otp !== "string" || email.length > MAX_EMAIL_LENGTH) {
      return NextResponse.json({ message: "Email and OTP are required." }, { status: 400 });
    }

    const emailLower = email.toLowerCase().trim();

    // Count the guess for this account before comparing (atomic).
    const exhausted = await enforceLimits(
      [authLimits.passwordResetGuess(emailLower)],
      "Too many failed attempts. Please request a new code."
    );
    if (exhausted) return exhausted;

    const user = await db.user.findUnique({
      where: { email: emailLower },
      select: {
        id: true,
        passwordResetToken: true,
        passwordResetExpiry: true,
      },
    });

    if (!user || !user.passwordResetToken || !user.passwordResetExpiry) {
      return NextResponse.json({ message: "No pending reset request for this email." }, { status: 400 });
    }

    if (new Date() > user.passwordResetExpiry) {
      // Clean up expired tokens
      await db.user.update({
        where: { id: user.id },
        data: {
          passwordResetToken: null,
          passwordResetExpiry: null,
        },
      });
      return NextResponse.json({ message: "Reset code expired. Please request a new code." }, { status: 400 });
    }

    // passwordResetToken holds a hash of the code (see lib/otp.ts).
    if (!(await compareOtp(otp, user.passwordResetToken, passwordResetContext(user.id)))) {
      return NextResponse.json({ message: "Incorrect code." }, { status: 400 });
    }

    // Success! Issue a short-lived reset session token
    // We do NOT clear the DB token yet, because the actual reset step needs it.
    const resetSessionToken = await signResetSessionToken(user.id);

    return NextResponse.json({ success: true, resetSessionToken }, { status: 200 });
  } catch (error) {
    requestLogger(request).error("verify-otp error", { error: error });
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
