import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify, importSPKI } from "jose";
import { requestIdFrom } from "@repo/logger";
import { loginPathForPath, matchesPrefix } from "@/lib/auth-routes";

/**
 * teacher-web Edge Proxy (Next.js 16.3)
 *
 * Runs at the edge on every request. Handles:
 * 1. JWT auth verification for protected routes
 * 2. Rate limiting for auth endpoints (in-memory per isolate)
 * 3. Security headers (X-Request-ID, cache control)
 * 4. Silent refresh flow for expired tokens
 */

// ── Auth config ────────────────────────────────────────────────────────
const PROTECTED_PREFIXES = [
  "/student",
  "/teacher",
  "/admin",
  "/onboarding",
  "/profile",
  "/live",
  "/session",
];
// next.config.ts rewrites these to /login/<role>. They sit under a protected
// prefix but are the login entry points, so a guest must be able to reach them.
const PUBLIC_PATHS = ["/teacher/login", "/student/login"];
const EXCLUDED_PREFIXES = ["/_next/", "/favicon"];
const ISSUER = "lm-auth";
const AUDIENCE = "lm-teacher-web";
const CLOCK_TOLERANCE_SECONDS = 5;

// ── Rate limiter (in-memory, per-isolate) ──────────────────────────────
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, max = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(key);

  // Prune old entries periodically
  if (rateLimitMap.size > 1000) {
    for (const [k, v] of rateLimitMap) {
      if (now > v.resetAt) rateLimitMap.delete(k);
    }
  }

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }

  entry.count += 1;
  return entry.count > max;
}

// ── Helpers ────────────────────────────────────────────────────────────
let cachedPublicKey: { pem: string; key: Promise<CryptoKey> } | null = null;

async function getPublicKey() {
  const raw = process.env.JWT_PUBLIC_KEY?.replace(/^["']|["']$/g, "");
  if (!raw) {
    cachedPublicKey = null;
    return null;
  }

  const normalizedPem = raw.replace(/\\n/g, "\n");
  let entry = cachedPublicKey;
  if (!entry || entry.pem !== normalizedPem) {
    entry = { pem: normalizedPem, key: importSPKI(normalizedPem, "RS256") };
    cachedPublicKey = entry;
  }

  try {
    return await entry.key;
  } catch {
    // Clear only this failed entry so a later request can retry cleanly.
    if (cachedPublicKey === entry) {
      cachedPublicKey = null;
    }
    return null;
  }
}

function isProtected(pathname: string): boolean {
  if (PUBLIC_PATHS.includes(pathname)) return false;
  return PROTECTED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

// ── Main proxy handler ─────────────────────────────────────────────────
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // One ID per request: forwarded to the handler (for its logs) and returned
  // to the client, so a user's report can be matched to the server logs.
  const requestId = requestIdFrom(request);
  const forwardedHeaders = new Headers(request.headers);
  forwardedHeaders.set("x-request-id", requestId);
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

  // ── 1. Skip excluded routes entirely ────────────────────────────────
  if (EXCLUDED_PREFIXES.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  const withRequestId = (res: NextResponse) => {
    res.headers.set("X-Request-ID", requestId);
    return res;
  };

  // ── 2. Rate limiting on auth endpoints ───────────────────────────────
  if (
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/register/student" ||
    pathname === "/api/auth/register/teacher"
  ) {
    if (checkRateLimit(`auth:${ip}`, 10, 60_000)) {
      return withRequestId(
        NextResponse.json(
          { message: "Too many requests. Please wait and try again." },
          { status: 429 }
        )
      );
    }
  }

  // General API rate limit
  if (pathname.startsWith("/api/")) {
    if (checkRateLimit(`api:${ip}`, 100, 60_000)) {
      return withRequestId(
        NextResponse.json(
          { message: "Rate limit exceeded. Please slow down." },
          { status: 429 }
        )
      );
    }
  }

  // ── CSRF protection for state-changing API routes ─────────────────────
  // Validate Origin header for POST/PUT/DELETE/PATCH to prevent CSRF
  const method = request.method.toUpperCase();
  if (pathname.startsWith("/api/") && ["POST", "PUT", "DELETE", "PATCH"].includes(method)) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    // Allow requests with no origin (same-origin, curl, mobile apps)
    // Block cross-origin requests that don't match the host.
    // Compare hostnames exactly (not a substring check) so
    // "https://teacher-web.example.com.attacker.com" can't sneak past
    // a host of "teacher-web.example.com".
    let originHost: string | null = null;
    if (origin) {
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = null; // malformed Origin header — treat as mismatch below
      }
    }
    if (origin && host && originHost !== host) {
      // Allow Google OAuth callback origins
      const allowedOrigins = [
        "accounts.google.com",
        "oauth2.googleapis.com",
        "www.googleapis.com",
      ];
      const isAllowed = originHost !== null && allowedOrigins.includes(originHost);
      if (!isAllowed) {
        return withRequestId(
          NextResponse.json(
            { message: "Cross-origin request rejected." },
            { status: 403 }
          )
        );
      }
    }
  }

  // ── 3. Security headers for all responses ────────────────────────────
  const response = isProtected(pathname)
    ? undefined // Will be set after auth check
    : NextResponse.next({ request: { headers: forwardedHeaders } });

  if (response) {
    response.headers.set("X-Request-ID", requestId);
    response.headers.set("X-DNS-Prefetch-Control", "on");
  }

  // ── 4. Auth check on protected page routes ──────────────────────────
  if (!isProtected(pathname)) {
    const res = response ?? NextResponse.next({ request: { headers: forwardedHeaders } });
    res.headers.set("X-Request-ID", requestId);
    return res;
  }

  const accessToken = request.cookies.get("lm_teacher_access_token")?.value;
  const refreshToken = request.cookies.get("lm_teacher_refresh_token")?.value;

  const targetPath = request.nextUrl.search ? `${pathname}${request.nextUrl.search}` : pathname;

  // A guest is sent to the login page of the portal they asked for, with the
  // original destination preserved for after sign-in.
  const loginUrlFor = () => {
    const url = new URL(loginPathForPath(pathname), request.url);
    url.searchParams.set("next", targetPath);
    return url;
  };

  if (!accessToken) {
    if (refreshToken) {
      const refreshUrl = new URL("/api/auth/silent-refresh", request.url);
      refreshUrl.searchParams.set("next", targetPath);
      return withRequestId(NextResponse.redirect(refreshUrl));
    }
    return withRequestId(NextResponse.redirect(loginUrlFor()));
  }

  // Verify the access token
  const publicKey = await getPublicKey();

  if (!publicKey) {
    if (process.env.NODE_ENV === "development") {
      console.warn("[Proxy] JWT_PUBLIC_KEY not set — allowing through in dev mode");
      return withRequestId(NextResponse.next({ request: { headers: forwardedHeaders } }));
    }
    return withRequestId(NextResponse.redirect(new URL("/login", request.url)));
  }

  try {
    const { payload } = await jwtVerify(accessToken, publicKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });

    const role = typeof payload.role === "string" ? payload.role : "";
    const emailVerified = payload.emailVerified;

    if (!emailVerified && pathname !== "/verify-email") {
      // The token can be stale: the account may have been verified since it
      // was issued. silent-refresh re-reads the database and either continues
      // to the page with a fresh token or sends a genuinely unverified account
      // to /verify-email, so it settles this without a redirect loop.
      if (refreshToken) {
        const refreshUrl = new URL("/api/auth/silent-refresh", request.url);
        refreshUrl.searchParams.set("next", targetPath);
        return withRequestId(NextResponse.redirect(refreshUrl));
      }
      const verifyUrl = new URL("/verify-email", request.url);
      verifyUrl.searchParams.set("next", targetPath);
      return withRequestId(NextResponse.redirect(verifyUrl));
    }

    if (matchesPrefix(pathname, "/teacher") && role !== "TEACHER") {
      return withRequestId(NextResponse.redirect(new URL(role === "STUDENT" ? "/student/dashboard" : "/login", request.url)));
    }

    if (matchesPrefix(pathname, "/student") && role !== "STUDENT") {
      return withRequestId(NextResponse.redirect(new URL(role === "TEACHER" ? "/teacher/dashboard" : "/login", request.url)));
    }

    if (matchesPrefix(pathname, "/admin") && role !== "ADMIN") {
      const dest =
        role === "TEACHER" ? "/teacher/dashboard" : role === "STUDENT" ? "/student/dashboard" : "/login";
      return withRequestId(NextResponse.redirect(new URL(dest, request.url)));
    }

    // Token valid — pass identity to server components
    forwardedHeaders.set("x-user-id", payload.sub ?? "");
    forwardedHeaders.set("x-user-role", role ?? "");

    const res = NextResponse.next({ request: { headers: forwardedHeaders } });
    return withRequestId(res);
  } catch {
    // Token invalid/expired
    if (refreshToken) {
      const refreshUrl = new URL("/api/auth/silent-refresh", request.url);
      refreshUrl.searchParams.set("next", targetPath);
      return withRequestId(NextResponse.redirect(refreshUrl));
    }

    const res = NextResponse.redirect(loginUrlFor());
    res.cookies.set("lm_teacher_access_token", "", { maxAge: 0, path: "/" });
    return withRequestId(res);
  }
}

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, brand assets
     *
     * NOTE: api/* is intentionally included here — the CSRF and rate-limit
     * checks above only apply to /api/*, and API routes still do their own
     * auth (requireAuth) since isProtected() below doesn't match /api paths.
     */
    "/((?!_next/static|_next/image|favicon.ico|brand).*)",
  ],
};
