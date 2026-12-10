import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import {
  signAccessToken,
  signRefreshToken,
  ACCESS_TOKEN_TTL_SECONDS,
} from "@/lib/tokens";
import { storeRefreshSession } from "@/lib/redis-session";
import { exceedsMaxBodySize } from "@/lib/rate-limit";
import { authLimits, authUnavailable, enforceLimits, tooManyRequests } from "@/lib/auth-limits";
import { AuthStoreUnavailableError } from "@/lib/auth-redis";
import { clientIp } from "@/lib/client-ip";
import { clearFailedLogins, releaseLoginAttempt, reserveLoginAttempt } from "@/lib/login-lockout";
import {
  MobileLoginRequestSchema,
  MobileTokenResponseSchema,
  type MobileTokenResponse,
} from "@repo/api-contracts";
import { requestLogger } from "@repo/logger";

/**
 * POST /api/v1/auth/mobile/login
 *
 * Mobile authentication endpoint.
 * Returns RS256 Bearer access token and Redis-tracked refresh token as JSON.
 */
export async function POST(request: NextRequest) {
  if (exceedsMaxBodySize(request)) {
    return NextResponse.json({ message: "Request body too large." }, { status: 413 });
  }

  const ip = clientIp(request);
  const limited = await enforceLimits(
    [authLimits.loginIp(ip)],
    "Too many login attempts. Please try again later."
  );
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }

  const parseResult = MobileLoginRequestSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      { message: "Validation error", errors: parseResult.error.issues },
      { status: 400 }
    );
  }
  const { email, password } = parseResult.data;

  // Same per-account lockout as the web login (shared Redis counter).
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

  try {
    const user = await db.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { studentProfile: true },
    });

    // Constant-time failure response to prevent user enumeration
    if (!user || !user.passwordHash || user.role !== "STUDENT") {
      return NextResponse.json({ message: "Invalid email or password." }, { status: 401 });
    }

    const isValid = await verifyPassword(password, user.passwordHash);
    if (!isValid) {
      return NextResponse.json({ message: "Invalid email or password." }, { status: 401 });
    }

    if (!user.emailVerified) {
      await releaseLoginAttempt(email); // the password was right
      return NextResponse.json({ message: "Email not verified. Please verify your email before logging in." }, { status: 403 });
    }

    if (user.studentProfile?.status === "SUSPENDED" || user.studentProfile?.status === "BLOCKED") {
      await releaseLoginAttempt(email);
      return NextResponse.json(
        { message: "This student account is suspended. Please contact support." },
        { status: 403 }
      );
    }

    await clearFailedLogins(email);

    const sessionId = crypto.randomUUID();
    const [accessToken, refreshToken] = await Promise.all([
      signAccessToken(user.id, user.role, true),
      signRefreshToken(user.id, sessionId),
    ]);

    await storeRefreshSession(user.id, sessionId, {
      ip,
      ua: request.headers.get("user-agent") ?? undefined,
    });

    const responsePayload: MobileTokenResponse = {
      accessToken,
      refreshToken,
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: user.id,
        email: user.email,
        name: user.studentProfile?.name ?? "Student",
        role: "STUDENT",
        avatarUrl: user.studentProfile?.avatarUrl ?? null,
      },
    };

    // Strict validation against shared contract
    const validated = MobileTokenResponseSchema.parse(responsePayload);
    return NextResponse.json(validated, { status: 200 });
  } catch (error) {
    requestLogger(request).error("[Mobile Auth] Login error", { error: error });
    await releaseLoginAttempt(email); // a server fault is not a wrong password
    return NextResponse.json({ message: "Internal server error during authentication." }, { status: 500 });
  }
}
