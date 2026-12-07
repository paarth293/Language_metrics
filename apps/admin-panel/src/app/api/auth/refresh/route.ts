import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyRefreshToken, signSession, signRefreshToken, accessCookieOptions, refreshCookieOptions } from "@/lib/auth";
import { rotateRefreshSessionWithGrace, revokeAllRefreshSessions } from "@/lib/redis-session";
import { db, withDbRetry, isTransientDbError } from "@repo/database";
import { requestLogger } from "@repo/logger";
import { authFailureHeaders, authFailurePage, classifyAuthFailure, type AuthFailure } from "@/lib/auth-unavailable";

function sanitizeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/";
  }
  return raw;
}

function appendLegacyRefreshClear(res: NextResponse) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.headers.append("Set-Cookie", `lm_admin_refresh_token=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Strict${secure}`);
}

function clearAdminCookies(res: NextResponse) {
  res.cookies.set("lm_admin_access_token", "", { maxAge: 0, path: "/" });
  res.cookies.set("lm_admin_refresh_token", "", { maxAge: 0, path: "/" });
  appendLegacyRefreshClear(res);
}

type RefreshOutcome =
  | { kind: "ok"; accessToken: string; refreshToken: string }
  | { kind: "invalid" }
  | { kind: "failed"; failure: AuthFailure };

async function performRefresh(request: NextRequest): Promise<RefreshOutcome> {
  const refreshToken = request.cookies.get("lm_admin_refresh_token")?.value;
  if (!refreshToken) return { kind: "invalid" };

  const payload = await verifyRefreshToken(refreshToken);
  if (!payload?.sub || !payload?.sid) return { kind: "invalid" };

  const log = requestLogger(request);
  try {
    const admin = await withDbRetry(() =>
      db.adminUser.findUnique({
        where: { userId: payload.sub },
        select: { userId: true, email: true, roleKey: true, isSuperAdmin: true, status: true },
      })
    );

    if (!admin || admin.status !== "ACTIVE") {
      await revokeAllRefreshSessions(payload.sub).catch(() => {});
      return { kind: "invalid" };
    }

    const candidateSessionId = crypto.randomUUID();
    const rotation = await rotateRefreshSessionWithGrace(
      admin.userId,
      payload.sid,
      candidateSessionId,
      {
        ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined,
        ua: request.headers.get("user-agent") ?? undefined,
      }
    );

    if (rotation.status === "reused") {
      await revokeAllRefreshSessions(admin.userId).catch(() => {});
      log.warn("[Auth] Rejected refresh token: session missing or outside grace window", { userId: admin.userId });
      return { kind: "invalid" };
    }

    const [accessToken, newRefreshToken] = await Promise.all([
      signSession({
        sub: admin.userId,
        email: admin.email,
        roleKey: admin.roleKey,
        isSuperAdmin: admin.isSuperAdmin,
      }),
      signRefreshToken(admin.userId, rotation.sessionId),
    ]);

    return { kind: "ok", accessToken, refreshToken: newRefreshToken };
  } catch (error) {
    // A dependency being down (503, try again) is not our own bug (500), and
    // neither signs the admin out: the cookies are left as they are.
    const failure = classifyAuthFailure(error);
    log.error("[Auth] Could not refresh the session", {
      userId: payload.sub,
      status: failure.status,
      transientDb: isTransientDbError(error),
      error,
    });
    return { kind: "failed", failure };
  }
}

function attachRefreshedCookies(res: NextResponse, accessToken: string, refreshToken: string) {
  res.cookies.set("lm_admin_access_token", accessToken, accessCookieOptions);
  res.cookies.set("lm_admin_refresh_token", refreshToken, refreshCookieOptions);
  // Clear any legacy /api/auth-scoped refresh cookie without overwriting the path=/ Map key
  appendLegacyRefreshClear(res);
}

/**
 * GET /api/auth/refresh
 *
 * Rotates the refresh token (with a short concurrent-tab grace window) and
 * issues a new access token, then redirects to `next`.
 */
export async function GET(request: NextRequest) {
  const nextPath = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
  const outcome = await performRefresh(request);

  if (outcome.kind === "failed") {
    const headers = authFailureHeaders(outcome.failure);
    // The proxy sends a browser here as a navigation, so it gets a page with
    // one "Try again" button. Nothing retries by itself, so an outage cannot
    // become a redirect loop, and no cookie is cleared. Anything else gets JSON.
    if (request.headers.get("accept")?.includes("text/html")) {
      return new NextResponse(authFailurePage(outcome.failure, nextPath), {
        status: outcome.failure.status,
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return NextResponse.json(
      { code: outcome.failure.code, message: outcome.failure.message },
      { status: outcome.failure.status, headers }
    );
  }

  if (outcome.kind === "invalid") {
    const failRedirectUrl = new URL("/login", request.url);
    failRedirectUrl.searchParams.set("error", "session_expired");
    failRedirectUrl.searchParams.set("next", nextPath);
    const res = NextResponse.redirect(failRedirectUrl);
    clearAdminCookies(res);
    return res;
  }

  const successResponse = NextResponse.redirect(new URL(nextPath, request.url));
  attachRefreshedCookies(successResponse, outcome.accessToken, outcome.refreshToken);
  return successResponse;
}

/**
 * POST /api/auth/refresh
 *
 * Silent background keepalive and fetch-on-401 refresh for active dashboard tabs.
 */
export async function POST(request: NextRequest) {
  const outcome = await performRefresh(request);

  if (outcome.kind === "failed") {
    return NextResponse.json(
      { code: outcome.failure.code, message: outcome.failure.message },
      { status: outcome.failure.status, headers: authFailureHeaders(outcome.failure) }
    );
  }

  if (outcome.kind === "invalid") {
    const res = NextResponse.json(
      { message: "Session expired." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
    clearAdminCookies(res);
    return res;
  }

  const res = NextResponse.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
  attachRefreshedCookies(res, outcome.accessToken, outcome.refreshToken);
  return res;
}
