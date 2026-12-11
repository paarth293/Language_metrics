import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, enforceLimits } from "@/lib/auth-limits";
import { clientIp } from "@/lib/client-ip";
import { registerTeacherSchema } from "@/features/auth/validators/auth";
import { isUploadedFileUrl } from "@/lib/uploaded-file-url";
import { AuthService } from "@/features/auth/services/auth-service";
import {
  EMAIL_ALREADY_EXISTS,
  completeRegistration,
  splitVerificationToken,
} from "@/features/auth/services/complete-registration";
import { requestLogger } from "@repo/logger";

/**
 * POST /api/auth/register/teacher
 * Body: { name, email, password, language, gender?, qualificationDocUrl,
 *         idProofDocUrl, experienceType, experienceDocUrl?, experienceDescription?,
 *         verificationToken }
 *
 * `verificationToken` is the one-time proof returned by
 * /api/auth/verify-registration-otp for the same email address.
 *
 * On success:
 *  - Creates user + teacher profile (status: PENDING — awaits admin approval).
 *  - Creates teacher document records for qualification, ID proof, and optional experience doc.
 *  - Issues access + refresh token cookies.
 *  - Returns 201 { user, sessionCreated }.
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
    const result = registerTeacherSchema.safeParse(fields);
    if (!result.success) {
      const message = result.error.issues[0]?.message ?? "Invalid inputs.";
      return NextResponse.json({ message }, { status: 400 });
    }

    // Same rule as onboarding: a document must be something our own upload
    // endpoint handed out, never an arbitrary link an admin would then open.
    const { qualificationDocUrl, idProofDocUrl, experienceDocUrl } = result.data;
    if (
      !isUploadedFileUrl(qualificationDocUrl) ||
      !isUploadedFileUrl(idProofDocUrl) ||
      (experienceDocUrl !== undefined && experienceDocUrl !== "" && !isUploadedFileUrl(experienceDocUrl))
    ) {
      return NextResponse.json({ message: "Please upload your documents again." }, { status: 400 });
    }

    return await completeRegistration(request, {
      ip,
      email: result.data.email,
      token,
      createAccount: (proof) => AuthService.registerTeacher(result.data, proof),
    });
  } catch (err: unknown) {
    const isP2002 =
      (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002") ||
      (err instanceof Error && err.message.includes("Unique constraint"));
    if (isP2002) return NextResponse.json(EMAIL_ALREADY_EXISTS, { status: 409 });

    requestLogger(request).error("[Register Teacher] Unhandled error", { error: err });
    return NextResponse.json(
      { message: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
