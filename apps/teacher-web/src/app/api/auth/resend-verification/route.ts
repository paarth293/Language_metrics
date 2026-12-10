import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { emailCodeContext, generateOtp, hashOtp } from "@/lib/otp";
import { sendVerificationOTP } from "@/lib/email";
import {
  authLimits,
  authUnavailable,
  emailDeliveryFailed,
  enforceLimits,
  reserveCodeEmail,
} from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { clientIp } from "@/lib/client-ip";
import { MAX_EMAIL_LENGTH } from "@/features/auth/validators/auth";
import { requestLogger } from "@repo/logger";

export async function POST(request: Request) {
  const limited = await enforceLimits(
    [authLimits.otpSendIp(clientIp(request))],
    "Too many requests. Please wait a few minutes."
  );
  if (limited) return limited;

  try {
    const body = await request.json();
    const { email } = body;

    if (!email || typeof email !== "string" || email.length > MAX_EMAIL_LENGTH) {
      return NextResponse.json({ message: "Email is required." }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const reservation = await reserveCodeEmail(normalizedEmail);
    if (!reservation.ok) return reservation.response;

    const user = await db.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        verificationCodes: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });

    // Do not reveal whether user exists
    if (!user || user.emailVerified) {
      await reservation.releaseQuota();
      return NextResponse.json({
        success: true,
        message: "If an account requires verification, a new verification code has been sent.",
      });
    }

    const lastCode = user.verificationCodes[0];
    if (lastCode) {
      // Cooldown of 60 seconds
      const elapsed = Date.now() - lastCode.createdAt.getTime();
      if (elapsed < 60_000) {
        await reservation.releaseQuota();
        return NextResponse.json({
          success: true,
          message: "If an account requires verification, a new verification code has been sent.",
        });
      }
    }

    // Clean up old codes
    await db.emailVerificationCode.deleteMany({
      where: { userId: user.id },
    });

    // Generate new code
    const otp = generateOtp();
    const codeHash = await hashOtp(otp, emailCodeContext(user.id));
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await db.emailVerificationCode.create({
      data: {
        userId: user.id,
        codeHash,
        expiresAt,
      },
    });

    if (!(await sendVerificationOTP(user.email, otp))) {
      // Drop the unsent code so it does not start the cooldown above.
      await db.emailVerificationCode.deleteMany({ where: { userId: user.id } });
      await reservation.release();
      return emailDeliveryFailed();
    }

    return NextResponse.json({
      success: true,
      message: "If an account requires verification, a new verification code has been sent.",
    });
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return authUnavailable();
    requestLogger(request).error("resend-verification error", { error: err });
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
