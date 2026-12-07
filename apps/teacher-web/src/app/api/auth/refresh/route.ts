import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyRefreshToken, signAccessToken, signRefreshToken, accessCookieOptions, refreshCookieOptions } from "@/lib/tokens";
import { rotateRefreshSessionWithGrace, revokeAllRefreshSessions } from "@/lib/redis-session";
import { authFailureHeaders, classifyAuthFailure } from "@/lib/auth-unavailable";
import { db, withDbRetry } from "@/lib/db";
import { requestLogger } from "@repo/logger";

function appendLegacyRefreshClear(res: NextResponse) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.headers.append("Set-Cookie", `lm_teacher_refresh_token=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
}

function clearTeacherCookies(res: NextResponse) {
  res.cookies.set("lm_teacher_access_token", "", { maxAge: 0, path: "/" });
  res.cookies.set("lm_teacher_refresh_token", "", { maxAge: 0, path: "/" });
  appendLegacyRefreshClear(res);
}

/**
 * POST /api/auth/refresh
 *
 * Silently refreshes the access token using the refresh token cookie.
 * Implements refresh token rotation with a short concurrent-request grace
 * window so multi-tab / parallel fetches do not revoke each other.
 */
export async function POST(request: NextRequest) {
  const refreshToken = request.cookies.get("lm_teacher_refresh_token")?.value;

  if (!refreshToken) {
    return NextResponse.json({ message: "No refresh token." }, { status: 401 });
  }

  // Verify the refresh token signature + expiry
  const payload = await verifyRefreshToken(refreshToken);
  if (!payload || !payload.sub || !payload.sid) {
    const res = NextResponse.json({ message: "Invalid refresh token." }, { status: 401 });
    clearTeacherCookies(res);
    return res;
  }

  const userId = payload.sub;
  const oldSessionId = payload.sid;
  const candidateSessionId = crypto.randomUUID();

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ua = request.headers.get("user-agent") ?? undefined;
  const log = requestLogger(request);

  try {
    // Verify account state before mutating the Redis session store
    const user = await withDbRetry(() =>
      db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          role: true,
          email: true,
          emailVerified: true,
          studentProfile: { select: { name: true, status: true } },
          teacherProfile: { select: { name: true } },
        },
      })
    );

    if (!user) {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.json({ message: "User not found." }, { status: 401 });
      clearTeacherCookies(res);
      return res;
    }

    if (
      user.role === "STUDENT" &&
      (user.studentProfile?.status === "SUSPENDED" || user.studentProfile?.status === "BLOCKED")
    ) {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.json({ message: "This account is suspended." }, { status: 403 });
      clearTeacherCookies(res);
      return res;
    }

    // Rotate session in Redis — atomic with 15s grace window for concurrent requests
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
      clearTeacherCookies(res);
      return res;
    }

    const [newAccessToken, newRefreshToken] = await Promise.all([
      signAccessToken(user.id, user.role, user.emailVerified),
      signRefreshToken(user.id, rotation.sessionId),
    ]);

    const name = user.studentProfile?.name ?? user.teacherProfile?.name ?? "User";

    const response = NextResponse.json(
      { user: { id: user.id, name, email: user.email, role: user.role } },
      { status: 200 }
    );

    response.cookies.set("lm_teacher_access_token", newAccessToken, accessCookieOptions);
    response.cookies.set("lm_teacher_refresh_token", newRefreshToken, refreshCookieOptions);
    appendLegacyRefreshClear(response);

    return response;
  } catch (err) {
    // A dependency being down (503, try again) is not the same as our own
    // bug (500), and neither signs the user out: the cookies stay as they are.
    const failure = classifyAuthFailure(err);
    log.error("[Refresh] Could not refresh the session", { userId, status: failure.status, error: err });
    return NextResponse.json(
      { code: failure.code, message: failure.message },
      { status: failure.status, headers: authFailureHeaders(failure) }
    );
  }
}
