import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { emailCodeContext, generateOtp, hashOtp } from "@/lib/otp";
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
import { sendMail } from "@/lib/zoho-mailer";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { escapeHtml } from "@/lib/sanitize";
import { requestLogger } from "@repo/logger";

/**
 * POST /api/auth/send-otp
 * Body: { email }
 *
 * Generates a 6-digit OTP, stores its HMAC in the EmailVerificationCode table,
 * and emails the code.
 *
 * Rate limiting: per IP, then a cooldown and hourly cap per address plus the
 * overall email quota (lib/auth-limits.ts). A failed send is not counted.
 *
 * Security:
 *  - The OTP is never stored in plaintext and never returned in the response.
 */
export async function POST(request: NextRequest) {
  // ── 1. Body size guard ──────────────────────────────────────────────────────
  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ message: "Request body too large." }, { status: 413 });
  }

  // ── 2. Parse & validate body ────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  const { email } = body as { email?: string };

  if (!email || typeof email !== "string") {
    return NextResponse.json({ message: "Email is required." }, { status: 400 });
  }

  // Basic email format check
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (email.length > MAX_EMAIL_LENGTH || !emailRegex.test(email)) {
    return NextResponse.json({ message: "Invalid email format." }, { status: 400 });
  }

  const normalizedEmail = email.toLowerCase().trim();

  // ── 3. Rate limiting ────────────────────────────────────────────────────────
  const limited = await enforceLimits(
    [authLimits.otpSendIp(clientIp(request))],
    "Too many code requests from this network. Please try again in a few minutes."
  );
  if (limited) return limited;

  let reservation;
  try {
    reservation = await reserveCodeEmail(normalizedEmail);
  } catch (err) {
    if (err instanceof AuthStoreUnavailableError) return authUnavailable();
    throw err;
  }
  if (!reservation.ok) return reservation.response;

  // ── 4. Look up user ─────────────────────────────────────────────────────────
  // Always return a generic success message to prevent email enumeration.
  const user = await db.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true, username: true, email: true },
  });

  if (!user) {
    // The per-address cooldown stays, so unknown and known addresses look alike.
    await reservation.releaseQuota();
    return NextResponse.json(
      { message: "If an account exists, a verification code has been sent." },
      { status: 200 }
    );
  }

  // ── 5. Generate OTP, hash, and save to DB ───────────────────────────────────
  const otp = generateOtp();
  const otpHash = await hashOtp(otp, emailCodeContext(user.id));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  // Clean up any old verification codes for this user, then store the new one
  await db.emailVerificationCode.deleteMany({
    where: { userId: user.id },
  });

  await db.emailVerificationCode.create({
    data: {
      userId: user.id,
      codeHash: otpHash,
      expiresAt,
    },
  });

  // ── 6. Send OTP email ───────────────────────────────────────────────────────
  try {
    await sendMail({
      to: user.email,
      subject: "Your Language Metrics verification code",
      html: `
        <div style="font-family:'Segoe UI',Roboto,sans-serif;max-width:480px;margin:0 auto;padding:32px">
          <div style="text-align:center;margin-bottom:24px">
            <h1 style="font-size:24px;font-weight:700;color:#1a1a2e;margin:0">Language Metrics</h1>
          </div>
          <p style="color:#4e5674;margin-bottom:8px">Hi ${escapeHtml(user.username || "there")} 👋</p>
          <p style="color:#4e5674;margin-bottom:24px">
            Use the following code to verify your email address. It expires in <strong>10 minutes</strong>.
          </p>
          <div style="background:#f8f6f1;border:2px solid #c7982f;border-radius:12px;padding:24px;text-align:center;margin-bottom:24px">
            <span style="font-size:36px;font-weight:700;letter-spacing:8px;color:#1a1a2e;font-family:monospace">${otp}</span>
          </div>
          <p style="color:#8a93a6;font-size:13px">
            If you didn't request this code, you can safely ignore this email.
            Do not share this code with anyone.
          </p>
          <hr style="border:none;border-top:1px solid #e8e5de;margin:24px 0" />
          <p style="color:#b0aaa0;font-size:11px;text-align:center">
            This is an automated message from Language Metrics. Please do not reply to this email.<br />
            © ${new Date().getFullYear()} Language Metrics. All rights reserved.
          </p>
        </div>
      `,
    });
  } catch (err) {
    requestLogger(request).error("[send-otp] Failed to send OTP email", { error: err });
    await reservation.release();
    return emailDeliveryFailed();
  }

  // ── 7. Success ──────────────────────────────────────────────────────────────
  return NextResponse.json(
    { message: "If an account exists, a verification code has been sent." },
    { status: 200 }
  );
}
