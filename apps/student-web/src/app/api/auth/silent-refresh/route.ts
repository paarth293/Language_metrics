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
import { authFailureHeaders, authFailurePage, classifyAuthFailure } from "@/lib/auth-unavailable";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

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
 * GET /api/auth/silent-refresh?next=/some/path
 *
 * Refreshes the student session on page navigations when the access token
 * expired while the refresh cookie is still valid.
 */
export async function GET(request: NextRequest) {
  const next = request.nextUrl.searchParams.get("next") ?? "/";
  const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";
  const origin = request.nextUrl.origin || APP_URL;

  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!refreshToken) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("next", safeNext);
    return NextResponse.redirect(loginUrl);
  }

  const payload = await verifyRefreshToken(refreshToken);
  if (!payload?.sub || !payload?.sid) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("next", safeNext);
    loginUrl.searchParams.set("reason", "session_expired");
    const res = NextResponse.redirect(loginUrl);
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
          role: true,
          emailVerified: true,
          studentProfile: { select: { status: true } },
        },
      })
    );

    if (!user || user.role !== "STUDENT") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.redirect(new URL("/login", origin));
      clearStudentCookies(res);
      return res;
    }

    if (user.studentProfile?.status === "SUSPENDED" || user.studentProfile?.status === "BLOCKED") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("reason", "suspended");
      const res = NextResponse.redirect(loginUrl);
      clearStudentCookies(res);
      return res;
    }

    const rotation = await rotateRefreshSessionWithGrace(userId, oldSessionId, candidateSessionId, {
      ip: ip ?? undefined,
      ua,
    });

    if (rotation.status === "reused") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      log.error("[SilentRefresh] Rotation failed. Possible token theft. All sessions revoked.", { userId });
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("reason", "security");
      const res = NextResponse.redirect(loginUrl);
      clearStudentCookies(res);
      return res;
    }

    const [newAccessToken, newRefreshToken] = await Promise.all([
      signAccessToken(user.id, user.role, user.emailVerified),
      signRefreshToken(user.id, rotation.sessionId),
    ]);

    const res = NextResponse.redirect(new URL(safeNext, origin));
    res.cookies.set(ACCESS_COOKIE, newAccessToken, accessCookieOptions);
    res.cookies.set(REFRESH_COOKIE, newRefreshToken, refreshCookieOptions);
    appendLegacyRefreshClear(res);

    return res;
  } catch (err) {
    const failure = classifyAuthFailure(err);
    log.error("[SilentRefresh] Could not refresh the student session", { userId, status: failure.status, error: err });
    const headers = authFailureHeaders(failure);

    // A browser navigation gets a page with one "Try again" button; anything
    // else gets JSON. Neither clears cookies or redirects, so an outage cannot
    // sign anyone out or loop back through the proxy.
    if (request.headers.get("accept")?.includes("text/html")) {
      return new NextResponse(authFailurePage(failure, safeNext), {
        status: failure.status,
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return NextResponse.json({ code: failure.code, message: failure.message }, { status: failure.status, headers });
  }
}
