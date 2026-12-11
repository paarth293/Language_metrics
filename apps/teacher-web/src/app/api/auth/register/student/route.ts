import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, enforceLimits } from "@/lib/auth-limits";
import { clientIp } from "@/lib/client-ip";
import { registerStudentSchema } from "@/features/auth/validators/auth";
import { AuthService } from "@/features/auth/services/auth-service";
import {
  EMAIL_ALREADY_EXISTS,
  completeRegistration,
  splitVerificationToken,
} from "@/features/auth/services/complete-registration";
import { requestLogger } from "@repo/logger";

/**
 * POST /api/auth/register/student
 * Body: { name, email, password, languageToLearn, proficiencyLevel?, dateOfBirth,
 *         verificationToken }
 *
 * `verificationToken` is the one-time proof returned by
 * /api/auth/verify-registration-otp for the same email address.
 *
 * On success:
 *  - Creates user + student profile.
 *  - Issues access + refresh token cookies.
 *  - Returns 201 { user, sessionCreated }. If `sessionCreated` is false the
 *    account exists and the user should log in.
 */
export async function POST(request: NextRequest) {
  try {
    if (exceedsMaxBodySize(request)) {
      return NextResponse.json({ message: "Request body too large." }, { status: 413 });
    }

    const ip = clientIp(request);
    const limited = await enforceLimits(
      [authLimits.registerIp(ip)],
      "Too many registration attempts from this network. Please wait a minute and try again."
    );
    if (limited) return limited;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
    }

    const { token, fields } = splitVerificationToken(body);
    const result = registerStudentSchema.safeParse(fields);
    if (!result.success) {
      const message = result.error.issues[0]?.message ?? "Invalid inputs.";
      return NextResponse.json({ message }, { status: 400 });
    }

    return await completeRegistration(request, {
      ip,
      email: result.data.email,
      token,
      createAccount: (proof) => AuthService.registerStudent(result.data, proof),
    });
  } catch (err: unknown) {
    const isP2002 =
      (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002") ||
      (err instanceof Error && err.message.includes("Unique constraint"));
    if (isP2002) return NextResponse.json(EMAIL_ALREADY_EXISTS, { status: 409 });

    requestLogger(request).error("[Register Student] Unhandled error", { error: err });
    return NextResponse.json(
      { message: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
