import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ACCESS_COOKIE, REFRESH_COOKIE, verifySession } from "./lib/auth";
import { generateCsrfToken } from "./lib/csrf";
import { requestIdFrom } from "@repo/logger";

export async function proxy(request: NextRequest) {
  const isLoginPage = request.nextUrl.pathname.startsWith("/login");
  const token = request.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  const targetPath = request.nextUrl.search
    ? `${request.nextUrl.pathname}${request.nextUrl.search}`
    : request.nextUrl.pathname;

  // Set custom headers so server components (guards.ts, logger) can read them
  const requestId = requestIdFrom(request);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  requestHeaders.set("x-request-id", requestId);

  let newCsrfToken: string | null = null;
  if (!request.cookies.get("csrf_token")?.value) {
    newCsrfToken = generateCsrfToken();
    requestHeaders.set("x-csrf-token", newCsrfToken);
  }

  const finalize = (res: NextResponse): NextResponse => {
    if (newCsrfToken) {
      res.cookies.set("csrf_token", newCsrfToken, {
        path: "/",
        sameSite: "strict",
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
      });
    }
    res.headers.set("X-Request-ID", requestId);
    return res;
  };

  if (!token) {
    if (refreshToken && !isLoginPage) {
      const refreshUrl = new URL("/api/auth/refresh", request.url);
      refreshUrl.searchParams.set("next", targetPath);
      return finalize(NextResponse.redirect(refreshUrl));
    }

    if (!isLoginPage) {
      return finalize(NextResponse.redirect(new URL("/login", request.url)));
    }

    return finalize(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  // Token exists → verify its signature, issuer, audience, and expiry
  const result = await verifySession(token);

  if (!result) {
    if (refreshToken && !isLoginPage) {
      const refreshUrl = new URL("/api/auth/refresh", request.url);
      refreshUrl.searchParams.set("next", targetPath);
      return finalize(NextResponse.redirect(refreshUrl));
    }

    const res = isLoginPage
      ? NextResponse.next({ request: { headers: requestHeaders } })
      : NextResponse.redirect(new URL("/login", request.url));
    res.cookies.set(ACCESS_COOKIE, "", { maxAge: 0, path: "/" });
    return finalize(res);
  }

  // Valid token -> inject sub/role BEFORE creating NextResponse.next so RSC/handlers receive them
  requestHeaders.set("x-user-id", result.sub);
  requestHeaders.set("x-user-role", result.roleKey);

  return finalize(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  // Apply middleware to all routes except api, _next/static, _next/image, and favicon/brand assets
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|brand).*)"],
};
