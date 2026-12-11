import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { generateOtp, hashOtp } from "@/lib/otp";
import { sendVerificationOTP } from "@/lib/email";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import {
  authLimits,
  authUnavailable,
  emailDeliveryFailed,
  enforceLimits,
  reserveCodeEmail,
} from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { clientIp } from "@/lib/client-ip";
import { registrationCodeContext, saveRegistrationCode } from "@/lib/registration-verification";
import { printForDevelopment } from "@/lib/dev-console";
import { requestLogger } from "@repo/logger";

/**
 * POST /api/auth/send-registration-otp
 * Body: { email }
 *
 * Emails a code that proves ownership of an address BEFORE any account exists.
 *
 * Limits: per IP, then per email (cooldown + hourly) and across all users (to
 * stay inside the email provider's quota). The per-email and overall limits
 * only count a code the provider accepted: if sending fails they are given
 * back, so the user can retry at once.
 *
 * Answers 200 only when a provider accepted the message.
 */
export async function POST(request: NextRequest) {
  try {
    if (exceedsMaxBodySize(request)) {
      return NextResponse.json({ message: "Request body too large." }, { status: 413 });
    }

    const limitedByIp = await enforceLimits(
      [authLimits.otpSendIp(clientIp(request))],
      "Too many code requests from this network. Please try again in a few minutes."
    );
    if (limitedByIp) return limitedByIp;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
    }

    const { email } = (body ?? {}) as { email?: string };

    if (!email || typeof email !== "string") {
      return NextResponse.json({ message: "Email is required." }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (normalizedEmail.length > 254 || !emailRegex.test(normalizedEmail)) {
      return NextResponse.json({ message: "Invalid email format." }, { status: 400 });
    }

    // ── 1. Check if email is already registered ─────────────────────────────────
    const [existingUser, existingAdmin] = await Promise.all([
      db.user?.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      }),
      db.adminUser?.findUnique({
        where: { email: normalizedEmail },
        select: { userId: true },
      }),
    ]);

    if (existingUser || existingAdmin) {
      return NextResponse.json(
        {
          code: "EMAIL_ALREADY_EXISTS",
          message:
            "This email address is already registered. Please use another email address or sign in to your existing account.",
        },
        { status: 409 }
      );
    }

    // ── 2. Reserve a send (atomic, so parallel requests send only one) ──────────
    const reservation = await reserveCodeEmail(normalizedEmail);
    if (!reservation.ok) return reservation.response;

    // ── 3. Store the code, then send it ─────────────────────────────────────────
    const otp = generateOtp();
    let emailSent = false;
    try {
      await saveRegistrationCode(
        normalizedEmail,
        await hashOtp(otp, registrationCodeContext(normalizedEmail))
      );

      // Local development only: there may be no email provider to deliver it.
      printForDevelopment([`🔑 REGISTRATION OTP FOR [${normalizedEmail}]: ${otp}`]);

      emailSent = await sendVerificationOTP(normalizedEmail, otp);
    } finally {
      if (!emailSent) await reservation.release();
    }

    if (!emailSent) {
      requestLogger(request).error("[send-registration-otp] Email send failed.");
      return emailDeliveryFailed();
    }

    return NextResponse.json(
      { message: "Verification code sent." },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return authUnavailable();
    requestLogger(request).error("[send-registration-otp] Unhandled error", { error: err });
    return NextResponse.json(
      { message: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
