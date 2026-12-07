import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  verifyRefreshToken,
  signAccessToken,
  signRefreshToken,
  accessCookieOptions,
  refreshCookieOptions,
} from "@/lib/tokens";
import { rotateRefreshSessionWithGrace, revokeAllRefreshSessions } from "@/lib/redis-session";
import { db, withDbRetry } from "@/lib/db";
import { requestLogger } from "@repo/logger";
import { loginPathForPath } from "@/lib/auth-routes";
import { authFailureHeaders, authFailurePage, classifyAuthFailure } from "@/lib/auth-unavailable";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

/** Login page of the portal the user was heading to, keeping their destination and why they were sent back. */
function loginRedirectUrl(origin: string, safeNext: string, reason?: string): URL {
  const path = safeNext.split(/[?#]/)[0] ?? "/";
  const url = new URL(loginPathForPath(path), origin);
  if (safeNext !== "/") url.searchParams.set("next", safeNext);
  if (reason) url.searchParams.set("reason", reason);
  return url;
}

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
 * GET /api/auth/silent-refresh?next=/some/path
 *
 * Called by the middleware when the access token is expired but a refresh token
 * cookie is present. Rotates atomically with a 15s grace window so concurrent
 * tab loads or RSC prefetches never revoke each other.
 */
export async function GET(request: NextRequest) {
  const next = request.nextUrl.searchParams.get("next") ?? "/";
  const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";

  const refreshToken = request.cookies.get("lm_teacher_refresh_token")?.value;
  const origin = request.nextUrl.origin || APP_URL;

  if (!refreshToken) {
    return NextResponse.redirect(loginRedirectUrl(origin, safeNext));
  }

  // 1. Verify refresh token
  const payload = await verifyRefreshToken(refreshToken);
  if (!payload?.sub || !payload?.sid) {
    const res = NextResponse.redirect(loginRedirectUrl(origin, safeNext, "session_expired"));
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
    // 2. Fetch user BEFORE mutating Redis so DB hiccups don't burn the session
    const user = await withDbRetry(() =>
      db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          role: true,
          emailVerified: true,
          studentProfile: { select: { status: true } },
        },
      })
    );

    if (!user) {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.redirect(loginRedirectUrl(origin, safeNext, "session_expired"));
      clearTeacherCookies(res);
      return res;
    }

    if (
      user.role === "STUDENT" &&
      (user.studentProfile?.status === "SUSPENDED" || user.studentProfile?.status === "BLOCKED")
    ) {
      await revokeAllRefreshSessions(userId).catch(() => {});
      const res = NextResponse.redirect(loginRedirectUrl(origin, safeNext, "suspended"));
      clearTeacherCookies(res);
      return res;
    }

    // 3. Rotate session atomically (with 15s grace window)
    const rotation = await rotateRefreshSessionWithGrace(userId, oldSessionId, candidateSessionId, {
      ip: ip ?? undefined,
      ua,
    });

    if (rotation.status === "reused") {
      await revokeAllRefreshSessions(userId).catch(() => {});
      log.error("[SilentRefresh] Rotation failed. Possible token theft. All sessions revoked.", { userId });
      const res = NextResponse.redirect(loginRedirectUrl(origin, safeNext, "security"));
      clearTeacherCookies(res);
      return res;
    }

    // 4. Issue new tokens (preserving winning sessionId if inside grace window)
    const [newAccessToken, newRefreshToken] = await Promise.all([
      signAccessToken(user.id, user.role, user.emailVerified),
      signRefreshToken(user.id, rotation.sessionId),
    ]);

    // 5. Redirect to original destination with new cookies. An account that
    // is still unverified cannot use the protected pages (the proxy would send
    // it straight back here), so it goes to the code-entry page instead.
    let destination = new URL(safeNext, origin);
    if (!user.emailVerified) {
      destination = new URL("/verify-email", origin);
      destination.searchParams.set("email", user.email);
    }
    const res = NextResponse.redirect(destination);
    res.cookies.set("lm_teacher_access_token", newAccessToken, accessCookieOptions);
    res.cookies.set("lm_teacher_refresh_token", newRefreshToken, refreshCookieOptions);
    appendLegacyRefreshClear(res);

    return res;
  } catch (err) {
    const failure = classifyAuthFailure(err);
    log.error("[SilentRefresh] Could not refresh the session", { userId, status: failure.status, error: err });
    const headers = authFailureHeaders(failure);

    // A browser navigation gets a page with one "Try again" button; anything
    // else (a prefetch, a script) gets the JSON the other auth routes return.
    // Neither clears cookies or redirects, so an outage cannot sign anyone out
    // or loop back through the proxy.
    if (request.headers.get("accept")?.includes("text/html")) {
      return new NextResponse(authFailurePage(failure, safeNext), {
        status: failure.status,
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return NextResponse.json({ code: failure.code, message: failure.message }, { status: failure.status, headers });
  }
}
