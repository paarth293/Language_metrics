/**
 * lib/tokens.ts — RS256 JWT tokens (access + refresh)
 *
 * Access tokens:  15-minute TTL, RS256, contain { sub, role }
 * Refresh tokens: 7-day TTL, RS256, contain { sub, sid (session ID) }
 */

import { SignJWT, jwtVerify, importPKCS8, importSPKI, type JWTPayload } from "jose";
import type { Role } from "@/types";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;        // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 3600; // 7 days

export const ACCESS_COOKIE = "lm_student_access_token";
export const REFRESH_COOKIE = "lm_student_refresh_token";

const ISSUER = "lm-auth";
const AUDIENCE = "lm-teacher-web";

const isProd = process.env.NODE_ENV === "production";

const CLOCK_TOLERANCE_SECONDS = 5;

let cachedPrivateKey: { pem: string; key: Promise<CryptoKey> } | null = null;
let cachedPublicKey: { pem: string; key: Promise<CryptoKey> } | null = null;

async function getPrivateKey() {
  let pem = process.env.JWT_PRIVATE_KEY;
  if (!pem) throw new Error("JWT_PRIVATE_KEY is not set");
  pem = pem.replace(/^["']|["']$/g, "");
  if (!cachedPrivateKey || cachedPrivateKey.pem !== pem) {
    cachedPrivateKey = { pem, key: importPKCS8(pem.replace(/\\n/g, "\n"), "RS256") };
  }
  return cachedPrivateKey.key;
}

async function getPublicKey() {
  let pem = process.env.JWT_PUBLIC_KEY;
  if (!pem) throw new Error("JWT_PUBLIC_KEY is not set");
  pem = pem.replace(/^["']|["']$/g, "");
  if (!cachedPublicKey || cachedPublicKey.pem !== pem) {
    cachedPublicKey = { pem, key: importSPKI(pem.replace(/\\n/g, "\n"), "RS256") };
  }
  return cachedPublicKey.key;
}

// ── Access token ─────────────────────────────────────────────────────────────

export interface AccessTokenPayload extends JWTPayload {
  sub: string;
  role: Role;
  emailVerified: boolean;
}

export async function signAccessToken(userId: string, role: Role, emailVerified: boolean = false): Promise<string> {
  const key = await getPrivateKey();
  return new SignJWT({ role, emailVerified })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload | null> {
  try {
    const key = await getPublicKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    return payload as AccessTokenPayload;
  } catch {
    return null;
  }
}

// ── Refresh token ─────────────────────────────────────────────────────────────

export interface RefreshTokenPayload extends JWTPayload {
  sub: string;
  sid: string;
}

export async function signRefreshToken(userId: string, sessionId: string): Promise<string> {
  const key = await getPrivateKey();
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${REFRESH_TOKEN_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifyRefreshToken(token: string): Promise<RefreshTokenPayload | null> {
  try {
    const key = await getPublicKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    return payload as RefreshTokenPayload;
  } catch {
    return null;
  }
}

// ── Cookie options ─────────────────────────────────────────────────────────────

// NOTE: this previously set `domain: ".localhost"` in production, which is
// invalid for any real deployment host — a Set-Cookie whose Domain doesn't
// match the current hostname's suffix is dropped by the browser entirely,
// so this was silently breaking login/session cookies in production for
// student-web. Removed to match teacher-web's (correct) cookie config: no
// explicit domain (defaults to the exact request host) and sameSite=lax,
// which is what a same-origin app that doesn't need cross-site cookie
// delivery should use.
export const accessCookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "lax" as const,
  path: "/",
  maxAge: ACCESS_TOKEN_TTL_SECONDS,
};

export const refreshCookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "lax" as const,
  path: "/",
  maxAge: REFRESH_TOKEN_TTL_SECONDS,
};

// ── Password Reset token ──────────────────────────────────────────────────────

export interface ResetSessionTokenPayload extends JWTPayload {
  sub: string;
  purpose: "password-reset";
}

export const RESET_SESSION_TTL_SECONDS = 10 * 60; // 10 minutes

export async function signResetSessionToken(userId: string): Promise<string> {
  const key = await getPrivateKey();
  return new SignJWT({ purpose: "password-reset" })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${RESET_SESSION_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifyResetSessionToken(token: string): Promise<ResetSessionTokenPayload | null> {
  try {
    const key = await getPublicKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    if (payload.purpose !== "password-reset") return null;
    return payload as ResetSessionTokenPayload;
  } catch {
    return null;
  }
}
