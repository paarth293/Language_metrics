import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { generateOtp, hashOtp, passwordResetContext } from "@/lib/otp";
import { sendPasswordResetOTP } from "@/lib/email";
import { authLimits, authUnavailable, enforceLimits, reserveCodeEmail } from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { clientIp } from "@/lib/client-ip";
import { MAX_EMAIL_LENGTH } from "@/features/auth/validators/auth";
import { requestLogger } from "@repo/logger";

export async function POST(request: Request) {
  try {
    const limited = await enforceLimits(
      [authLimits.otpSendIp(clientIp(request))],
      "Too many password reset requests. Please try again later."
    );
    if (limited) return limited;

    const body = await request.json();
    const { email } = body;

    if (!email || typeof email !== "string" || email.length > MAX_EMAIL_LENGTH) {
      return NextResponse.json({ message: "Valid email is required." }, { status: 400 });
    }

    const emailLower = email.toLowerCase().trim();

    // Per-address cooldown and hourly cap, plus the overall email quota.
    const reservation = await reserveCodeEmail(emailLower);
    if (!reservation.ok) return reservation.response;

    const user = await db.user.findUnique({
      where: { email: emailLower },
      select: { id: true, email: true },
    });

    // Always return generic success to prevent email enumeration
    const genericResponse = NextResponse.json(
      { message: "If an account exists, a password reset code has been sent." },
      { status: 200 }
    );

    if (!user) {
      await reservation.releaseQuota();
      return genericResponse;
    }

    const otp = generateOtp();
    const codeHash = await hashOtp(otp, passwordResetContext(user.id));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await db.user.update({
      where: { id: user.id },
      data: {
        passwordResetToken: codeHash,
        passwordResetExpiry: expiresAt,
      },
    });

    // Send email (blocking so Vercel doesn't kill it). A failure keeps the
    // generic answer (anything else would reveal that the account exists), but
    // is not counted, so the user can ask again straight away.
    if (!(await sendPasswordResetOTP(user.email, otp))) {
      requestLogger(request).error("[forgot-password] Reset email failed");
      await reservation.release();
    }

    return genericResponse;
  } catch (error) {
    if (error instanceof AuthStoreUnavailableError) return authUnavailable();
    requestLogger(request).error("send-otp error", { error: error });
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
