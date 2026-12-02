/**
 * lib/auth.ts — RS256 JWT tokens for Admin Panel (access + refresh)
 *
 * Access tokens:  15-minute TTL, RS256, contain admin identity details
 * Refresh tokens: 7-day TTL, RS256, contain { sub, sid }
 */

import { SignJWT, jwtVerify, importPKCS8, importSPKI, type JWTPayload } from "jose";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;        // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 3600; // 7 days

export const ACCESS_COOKIE = "lm_admin_access_token";
export const REFRESH_COOKIE = "lm_admin_refresh_token";
export const TRUSTED_DEVICE_COOKIE = "lm_trusted_device";

const ISSUER = "lm-admin-panel";
const AUDIENCE = "lm-admin";

const isProd = process.env.NODE_ENV === "production";

export interface AdminSessionToken extends JWTPayload {
  sub: string;
  email: string;
  roleKey: string;
  isSuperAdmin: boolean;
}

export interface RefreshTokenPayload extends JWTPayload {
  sub: string;
  sid: string;
}

const CLOCK_TOLERANCE_SECONDS = 5;

let cachedPrivateKey: { pem: string; key: Promise<CryptoKey> } | null = null;
let cachedPublicKey: { pem: string; key: Promise<CryptoKey> } | null = null;

async function getPrivateKey() {
  let pem = process.env.JWT_PRIVATE_KEY;
  if (!pem) throw new Error("JWT_PRIVATE_KEY is not set. Refusing to start.");
  pem = pem.replace(/^["']|["']$/g, "");
  if (!cachedPrivateKey || cachedPrivateKey.pem !== pem) {
    cachedPrivateKey = { pem, key: importPKCS8(pem.replace(/\\n/g, "\n"), "RS256") };
  }
  return cachedPrivateKey.key;
}

async function getPublicKey() {
  let pem = process.env.JWT_PUBLIC_KEY;
  if (!pem) throw new Error("JWT_PUBLIC_KEY is not set. Refusing to start.");
  pem = pem.replace(/^["']|["']$/g, "");
  if (!cachedPublicKey || cachedPublicKey.pem !== pem) {
    cachedPublicKey = { pem, key: importSPKI(pem.replace(/\\n/g, "\n"), "RS256") };
  }
  return cachedPublicKey.key;
}

// ── Access token ─────────────────────────────────────────────────────────────

export async function signSession(payload: {
  sub: string;
  email: string;
  roleKey: string;
  isSuperAdmin: boolean;
}): Promise<string> {
  const key = await getPrivateKey();
  return new SignJWT({
    email: payload.email,
    roleKey: payload.roleKey,
    isSuperAdmin: payload.isSuperAdmin,
  })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(payload.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifySession(token: string): Promise<AdminSessionToken | null> {
  try {
    const key = await getPublicKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    return payload as AdminSessionToken;
  } catch {
    return null;
  }
}

// ── Refresh token ─────────────────────────────────────────────────────────────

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

// ── Trusted Device Token ──────────────────────────────────────────────────────

export const TRUSTED_DEVICE_TTL_SECONDS = 30 * 24 * 3600; // 30 days

export async function signTrustedDeviceToken(userId: string): Promise<string> {
  const key = await getPrivateKey();
  return new SignJWT({ purpose: "trusted_device" })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${TRUSTED_DEVICE_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifyTrustedDeviceToken(token: string): Promise<string | null> {
  try {
    const key = await getPublicKey();
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    if (payload.purpose !== "trusted_device") return null;
    return payload.sub ?? null;
  } catch {
    return null;
  }
}

// ── Cookie options ─────────────────────────────────────────────────────────────

export const accessCookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "strict" as const,
  path: "/",
  maxAge: ACCESS_TOKEN_TTL_SECONDS,
};

export const refreshCookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "strict" as const,
  path: "/",
  maxAge: REFRESH_TOKEN_TTL_SECONDS,
};

export const trustedDeviceCookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "lax" as const,
  path: "/",
  maxAge: TRUSTED_DEVICE_TTL_SECONDS,
};
