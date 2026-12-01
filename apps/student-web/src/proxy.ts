import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requestIdFrom } from "@repo/logger";

/**
 * student-web Edge Proxy (Next.js 16.3)
 *
 * Scope: every API route.
 * - `/api/v1/*`: CORS for the mobile app's web target (below).
 * - Every other `/api/*` route: an Origin check on writes (#18), since those
 *   routes authenticate with cookies and SameSite=Lax was the only CSRF defence.
 *
 * Why this exists
 * ───────────────
 * The student mobile app (apps/student-mobile) talks to `/api/v1/*` with a
 * Bearer token. Native iOS/Android builds are not subject to CORS, but the
 * Expo web target (`expo start --web`, http://localhost:8081) runs inside a
 * browser, which sends a CORS preflight (`OPTIONS`) before every request that
 * carries `Authorization` or `Content-Type: application/json`. Without an
 * `Access-Control-Allow-Origin` response header the browser blocks the call:
 *
 *   "Access to fetch at '.../api/v1/teachers' from origin 'http://localhost:8081'
 *    has been blocked by CORS policy"
 *
 * Security model
 * ──────────────
 * - `/api/v1/*` authenticates with `Authorization: Bearer <RS256 JWT>` only.
 *   It never reads cookies, so `Access-Control-Allow-Credentials` is NOT sent
 *   and cookie-based web routes (`/api/students/*`, `/api/auth/*`) are untouched.
 * - Origins are allow-listed, never `*`:
 *     • `MOBILE_WEB_ALLOWED_ORIGINS` (comma-separated) in every environment
 *     • Expo dev-server origins are added automatically when NODE_ENV !== "production"
 */

const DEV_EXPO_ORIGINS = [
  "http://localhost:8081",
  "http://127.0.0.1:8081",
  "http://localhost:19006",
  "http://127.0.0.1:19006",
];

const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Authorization, Content-Type, Accept, X-Request-ID";
const PREFLIGHT_MAX_AGE_SECONDS = "600";

function getAllowedOrigins(): Set<string> {
  const configured = (process.env.MOBILE_WEB_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const origins = new Set(configured);
  if (process.env.NODE_ENV !== "production") {
    for (const o of DEV_EXPO_ORIGINS) origins.add(o);
  }
  return origins;
}

function applyCorsHeaders(response: NextResponse, origin: string): NextResponse {
  response.headers.set("Access-Control-Allow-Origin", origin);
  response.headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
  response.headers.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
  response.headers.set("Access-Control-Max-Age", PREFLIGHT_MAX_AGE_SECONDS);
  // Responses differ per Origin — keep shared caches from mixing them up.
  response.headers.append("Vary", "Origin");
  return response;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Called server-to-server and authenticated by signature, not cookies. */
const WEBHOOK_PREFIX = "/api/webhooks/";

/**
 * Cookie routes: reject a write whose Origin host differs from Host (same
 * check as teacher-web's proxy). Hosts are compared exactly, so a look-alike
 * domain can't pass; a malformed or "null" Origin counts as a mismatch. A
 * request with no Origin (curl, server-to-server) passes, as in teacher-web.
 */
function rejectCrossOriginWrite(request: NextRequest): NextResponse | null {
  if (!WRITE_METHODS.has(request.method.toUpperCase())) return null;
  if (request.nextUrl.pathname.startsWith(WEBHOOK_PREFIX)) return null;
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const host = request.headers.get("host") ?? request.nextUrl.host;
  let originHost: string | null = null;
  try {
    originHost = new URL(origin).host;
  } catch {
    originHost = null;
  }
  if (originHost && originHost === host) return null;
  return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
}

export function proxy(request: NextRequest) {
  const requestId = requestIdFrom(request);
  const forwardedHeaders = new Headers(request.headers);
  forwardedHeaders.set("x-request-id", requestId);

  const attachRequestId = (res: NextResponse): NextResponse => {
    res.headers.set("X-Request-ID", requestId);
    return res;
  };

  const next = () => NextResponse.next({ request: { headers: forwardedHeaders } });

  if (!request.nextUrl.pathname.startsWith("/api/v1/")) {
    return attachRequestId(rejectCrossOriginWrite(request) ?? next());
  }

  const origin = request.headers.get("origin");

  // Same-origin / native mobile requests carry no Origin header: pass through.
  if (!origin) {
    return attachRequestId(next());
  }

  const isAllowed = getAllowedOrigins().has(origin);

  if (request.method === "OPTIONS") {
    if (!isAllowed) {
      return attachRequestId(new NextResponse(null, { status: 403 }));
    }
    return attachRequestId(applyCorsHeaders(new NextResponse(null, { status: 204 }), origin));
  }

  const response = next();
  return attachRequestId(isAllowed ? applyCorsHeaders(response, origin) : response);
}

export const config = {
  matcher: ["/api/:path*"],
};
