import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requestLogger } from "@repo/logger";
import { db } from "@/lib/db";
import { authLimits, authUnavailable, enforceLimits } from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { consumeRegistrationProof, type RegistrationProof } from "@/lib/registration-verification";
import { signAccessToken, signRefreshToken, accessCookieOptions, refreshCookieOptions } from "@/lib/tokens";
import { storeRefreshSession } from "@/lib/redis-session";
import type { User } from "@/types";

export const EMAIL_ALREADY_EXISTS = {
  code: "EMAIL_ALREADY_EXISTS",
  message:
    "This email address is already registered. Please use another email address or sign in to your existing account.",
};

const VERIFICATION_REQUIRED = {
  code: "EMAIL_VERIFICATION_REQUIRED",
  message: "Please verify your email address again to finish creating your account.",
};

/** Split the proof token off the body so the strict form schema accepts the rest. */
export function splitVerificationToken(body: unknown): { token: unknown; fields: unknown } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { token: undefined, fields: body };
  }
  const { verificationToken, ...fields } = body as Record<string, unknown>;
  return { token: verificationToken, fields };
}

/**
 * Everything after the form is validated, shared by both registration routes:
 * use up the proof token → per-email limit → save the account → start a session.
 *
 * The per-email limit counts only requests that hold a valid token. Counting
 * the others would let anyone who knows an address stop its owner signing up.
 * (Requests without a token are still limited per IP by the route.)
 *
 * Saving the account and starting the session are separate outcomes. Once the
 * account is committed the caller is told it exists, even if the session could
 * not be started.
 */
export async function completeRegistration(
  request: NextRequest,
  options: {
    ip: string;
    email: string;
    token: unknown;
    createAccount: (proof: RegistrationProof) => Promise<{ user: User } | null>;
  }
): Promise<NextResponse> {
  const { ip, email, token, createAccount } = options;

  let proof: RegistrationProof | null;
  try {
    proof = await consumeRegistrationProof(token, email);
  } catch (error) {
    if (error instanceof AuthStoreUnavailableError) return authUnavailable();
    throw error;
  }

  if (!proof) {
    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
    return existing
      ? NextResponse.json(EMAIL_ALREADY_EXISTS, { status: 409 })
      : NextResponse.json(VERIFICATION_REQUIRED, { status: 403 });
  }

  const giveTokenBack = () =>
    proof.restore().catch((error) =>
      requestLogger(request).warn("[Register] Could not restore the proof token", { error })
    );

  const limited = await enforceLimits(
    [authLimits.registerEmail(email)],
    "Too many registration attempts for this email address. Please try again later."
  );
  if (limited) {
    await giveTokenBack();
    return limited;
  }

  let created: { user: User } | null;
  try {
    created = await createAccount(proof);
  } catch (error) {
    // Nothing was saved (the write is atomic), so let the same token be retried.
    await giveTokenBack();
    throw error;
  }
  if (!created) return NextResponse.json(EMAIL_ALREADY_EXISTS, { status: 409 });

  try {
    const sessionId = crypto.randomUUID();
    const [accessToken, refreshToken] = await Promise.all([
      signAccessToken(created.user.id, created.user.role, true),
      signRefreshToken(created.user.id, sessionId),
    ]);
    await storeRefreshSession(created.user.id, sessionId, {
      ip,
      ua: request.headers.get("user-agent") ?? undefined,
    });

    const response = NextResponse.json(
      { user: created.user, requiresVerification: false, sessionCreated: true },
      { status: 201 }
    );
    response.cookies.set("lm_teacher_access_token", accessToken, accessCookieOptions);
    response.cookies.set("lm_teacher_refresh_token", refreshToken, refreshCookieOptions);
    return response;
  } catch (error) {
    requestLogger(request).error("[Register] Account saved but the session could not be started", { error });
    return NextResponse.json(
      {
        user: created.user,
        requiresVerification: false,
        sessionCreated: false,
        message: "Your account has been created. Please log in to continue.",
      },
      { status: 201 }
    );
  }
}
