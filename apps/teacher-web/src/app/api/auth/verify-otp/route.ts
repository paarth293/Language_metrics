import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { compareOtp, emailCodeContext } from "@/lib/otp";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, enforceLimits, maxOtpAttempts } from "@/lib/auth-limits";
import { clientIp } from "@/lib/client-ip";


/**
 * POST /api/auth/verify-otp
 * Body: { email, otp }
 *
 * Validates the submitted 6-digit OTP against the most recent EmailVerificationCode
 * row for the user (the same store `send-otp`/the registration OTP flow write to
 * and that `verify-email`'s POST handler reads) — NOT the User.emailVerificationToken
 * field, which only ever holds a bcrypt hash of the long link-style verification
 * token used by the GET /api/auth/verify-email flow, never an OTP hash.
 *
 * Security:
 *  - Each guess is counted on the EmailVerificationCode row before comparing,
 *    atomically, so parallel requests cannot exceed the limit.
 *  - After 5 wrong attempts the code is invalidated — user must request a new one.
 *  - Expired codes are rejected.
 *  - On success: emailVerified is set to true and the code row is deleted.
 */
export async function POST(request: NextRequest) {
  // ── 1. Body size guard ──────────────────────────────────────────────────────
  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ message: "Request body too large." }, { status: 413 });
  }

  // ── 1b. Per-IP rate limiting ────────────────────────────────────────────────
  const limited = await enforceLimits(
    [authLimits.otpVerifyIp(clientIp(request))],
    "Too many attempts. Please wait and try again."
  );
  if (limited) return limited;

  // ── 2. Parse & validate body ────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  const { email, otp } = body as { email?: string; otp?: string };

  if (!email || typeof email !== "string") {
    return NextResponse.json({ message: "Email is required." }, { status: 400 });
  }
  if (!otp || typeof otp !== "string") {
    return NextResponse.json({ message: "Verification code is required." }, { status: 400 });
  }

  // OTP must be exactly 6 digits
  if (!/^\d{6}$/.test(otp)) {
    return NextResponse.json({ message: "Invalid verification code format." }, { status: 400 });
  }

  const normalizedEmail = email.toLowerCase().trim();

  // ── 3. Look up user and their most recent verification code ─────────────────
  const user = await db.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      emailVerified: true,
      verificationCodes: {
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });

  if (!user) {
    return NextResponse.json(
      { message: "No pending verification for this email." },
      { status: 400 }
    );
  }

  if (user.emailVerified) {
    return NextResponse.json({ message: "Email is already verified." }, { status: 400 });
  }

  const verificationCode = user.verificationCodes[0];
  if (!verificationCode) {
    return NextResponse.json(
      { message: "No pending verification for this email." },
      { status: 400 }
    );
  }

  // ── 4. Check expiry ────────────────────────────────────────────────────────
  const now = new Date();
  if (verificationCode.expiresAt < now) {
    return NextResponse.json(
      { message: "Code expired. Please request a new one." },
      { status: 400 }
    );
  }

  // ── 5. Spend one guess ─────────────────────────────────────────────────────
  // The database checks the condition and increments in one statement.
  const spent = await db.emailVerificationCode.updateMany({
    where: { id: verificationCode.id, attempts: { lt: maxOtpAttempts() } },
    data: { attempts: { increment: 1 } },
  });
  if (spent.count === 0) {
    return NextResponse.json(
      { message: "Too many incorrect attempts. Please request a new code." },
      { status: 429 }
    );
  }

  // ── 6. Compare OTP ─────────────────────────────────────────────────────────
  if (!(await compareOtp(otp, verificationCode.codeHash, emailCodeContext(user.id)))) {
    return NextResponse.json(
      { message: "Incorrect code." },
      { status: 400 }
    );
  }

  // ── 7. OTP matches — verify the user and consume the code ───────────────────
  await db.$transaction([
    db.user.update({
      where: { id: user.id },
      data: { emailVerified: true },
    }),
    db.emailVerificationCode.delete({
      where: { id: verificationCode.id },
    }),
  ]);

  return NextResponse.json(
    { success: true, message: "Email verified successfully." },
    { status: 200 }
  );
}
