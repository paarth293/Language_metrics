import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  verifyRefreshToken,
  signAccessToken,
  signRefreshToken,
  accessCookieOptions,
  refreshCookieOptions,
} from "@/lib/tokens";
import { rotateRefreshSessionWithGrace, revokeAllRefreshSessions } from "@/lib/redis-session";
import { db, withDbRetry } from "@/lib/db";
import { requestLogger } from "@repo/logger";

function appendLegacyRefreshClear(res: NextResponse) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.headers.append("Set-Cookie", `${REFRESH_COOKIE}=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
}

function clearStudentCookies(res: NextResponse) {
  res.cookies.set(ACCESS_COOKIE, "", { maxAge: 0, path: "/" });
  res.cookies.set(REFRESH_COOKIE, "", { maxAge: 0, path: "/" });
  appendLegacyRefreshClear(res);
}

/**
 * POST /api/auth/refresh
 *
 * Refreshes the student access token using the httpOnly refresh token cookie.
 * Uses a 15s Redis grace window for concurrent requests so parallel fetches
 * in the same tab or across tabs never trigger false theft revocation.
 */
export async function POST(request: NextRequest) {
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;

  if (!refreshToken) {
    return NextResponse.json({ message: "No refresh token." }, { status: 401 });
  }

  const payload = await verifyRefreshToken(refreshToken);
  if (!payload || !payload.sub || !payload.sid) {
    const res = NextResponse.json({ message: "Invalid refresh token." }, { status: 401 });
    clearStudentCookies(res);
    return res;
  }

  const userId = payload.sub;
  const oldSessionId = payload.sid;
  const candidateSessionId = crypto.randomUUID();
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ua = request.headers.get("user-agent") ?? undefined;
  const log = requestLogger(request);

  try {
    const user = await withDbRetry(() =>
      db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          role: true,
          emailVerified: true,
          studentProfile: { select: { name: true, status: true } },
        },
      })
    );

    if (!user || user.role !== "STUDENT") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.json({ message: "User not found." }, { status: 401 });
      clearStudentCookies(res);
      return res;
    }

    if (user.studentProfile?.status === "SUSPENDED" || user.studentProfile?.status === "BLOCKED") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.json(
        { message: "This account is suspended. Contact support for assistance." },
        { status: 403 }
      );
      clearStudentCookies(res);
      return res;
    }

    const rotation = await rotateRefreshSessionWithGrace(userId, oldSessionId, candidateSessionId, {
      ip: ip ?? undefined,
      ua,
    });

    if (rotation.status === "reused") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      log.error("[Refresh] Rotation failed. Possible token theft. All sessions revoked.", { userId });
      const res = NextResponse.json(
        {
          code: "SESSION_STOLEN",
          message: "Security alert: your session was invalidated. Please log in again.",
        },
        { status: 401 }
      );
      clearStudentCookies(res);
      return res;
    }

    const [newAccessToken, newRefreshToken] = await Promise.all([
      signAccessToken(user.id, user.role, user.emailVerified),
      signRefreshToken(user.id, rotation.sessionId),
    ]);

    const response = NextResponse.json(
      {
        user: {
          id: user.id,
          name: user.studentProfile?.name ?? "Student",
          email: user.email,
          role: user.role,
          emailVerified: user.emailVerified,
        },
      },
      { status: 200 }
    );

    response.cookies.set(ACCESS_COOKIE, newAccessToken, accessCookieOptions);
    response.cookies.set(REFRESH_COOKIE, newRefreshToken, refreshCookieOptions);
    appendLegacyRefreshClear(response);

    return response;
  } catch (err) {
    log.error("[Refresh] Temporary error during student token refresh", { userId, error: err });
    return NextResponse.json(
      { message: "Authentication service temporarily unavailable. Please retry." },
      { status: 503, headers: { "Retry-After": "3", "Cache-Control": "no-store" } }
    );
  }
}
