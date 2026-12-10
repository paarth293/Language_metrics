import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { AuthService } from "@/features/auth/services/auth-service";
import { loginSchema } from "@/features/auth/validators/auth";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, authUnavailable, enforceLimits, tooManyRequests } from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { clientIp } from "@/lib/client-ip";
import { signAccessToken, signRefreshToken, accessCookieOptions, refreshCookieOptions } from "@/lib/tokens";
import { storeRefreshSession } from "@/lib/redis-session";
import { clearFailedLogins, releaseLoginAttempt, reserveLoginAttempt } from "@/lib/login-lockout";
import { requestLogger } from "@repo/logger";

/**
 * POST /api/auth/login
 * Body: { email, password, role? }
 *
 * Security layers:
 *  1. Body size guard
 *  2. Rate limiter — per IP (300/min by default: a college shares one address),
 *     then a lockout after 5 failures per account
 *  3. Zod strict schema validation
 *  4. AuthService — constant-time bcrypt comparison + email verification check
 *  5. Issues httpOnly access + refresh token cookies (no token in response body)
 */
export async function POST(request: NextRequest) {
  // 1. Body size guard
  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ message: "Request body too large." }, { status: 413 });
  }

  // 2. Rate limiting per IP (Redis sliding window)
  const ip = clientIp(request);
  const limited = await enforceLimits(
    [authLimits.loginIp(ip)],
    "Too many login attempts from this network. Please wait a minute and try again."
  );
  if (limited) return limited;

  // 3. Parse + validate body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  const result = loginSchema.safeParse(body);
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? "Invalid inputs.";
    return NextResponse.json({ message }, { status: 400 });
  }

  const { email } = result.data;

  // Per-email lockout: a per-IP limit alone does not slow distributed
  // credential stuffing against one account (#35).
  let lockedFor: number;
  try {
    lockedFor = await reserveLoginAttempt(email);
  } catch (error) {
    if (error instanceof AuthStoreUnavailableError) return authUnavailable();
    throw error;
  }
  if (lockedFor > 0) {
    return tooManyRequests("Too many failed attempts for this account. Please try again later.", lockedFor);
  }

  // 4. Authenticate + 5. Issue tokens
  try {
    const authResult = await AuthService.login(result.data);
    if ("error" in authResult) {
      if (authResult.error === "UNVERIFIED_EMAIL") {
        await releaseLoginAttempt(email); // the password was right
        return NextResponse.json(
          { error: "UNVERIFIED_EMAIL", message: "Please verify your email address." },
          { status: 403 }
        );
      }
      // The attempt reserved above stands as a failure.
      if (authResult.error === "USER_NOT_FOUND") {
        return NextResponse.json({ message: "Invalid email or password." }, { status: 401 });
      }
      return NextResponse.json({ message: "Invalid credentials." }, { status: 401 });
    }

    await clearFailedLogins(email);

    // Issue tokens — httpOnly cookies only, never in response body
    const sessionId = crypto.randomUUID();
    const [accessToken, refreshToken] = await Promise.all([
      signAccessToken(authResult.user.id, authResult.user.role, true), // email verified — checked above
      signRefreshToken(authResult.user.id, sessionId),
    ]);

    await storeRefreshSession(authResult.user.id, sessionId, {
      ip,
      ua: request.headers.get("user-agent") ?? undefined,
    });

    const response = NextResponse.json(
      { user: authResult.user },
      { status: 200 }
    );

    response.cookies.set("lm_teacher_access_token", accessToken, accessCookieOptions);
    response.cookies.set("lm_teacher_refresh_token", refreshToken, refreshCookieOptions);

    return response;
  } catch (err: unknown) {
    requestLogger(request).error("POST /api/auth/login error", { error: err });
    await releaseLoginAttempt(email); // a server fault is not a wrong password
    // Distinguish between database connectivity issues and other errors
    const errObj = err instanceof Error ? err : new Error(String(err));
    const message = errObj.message;
    if (message.includes("database server") || message.includes("ECONNREFUSED") || message.includes("ETIMEOUT") || message.includes("Can't reach")) {
      return NextResponse.json(
        { message: "Service temporarily unavailable. Please try again in a moment." },
        { status: 503 }
      );
    }
    if (message.includes("REDIS_URL") || message.includes("Redis")) {
      return NextResponse.json(
        { message: "Service temporarily unavailable. Please try again in a moment." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { message: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
