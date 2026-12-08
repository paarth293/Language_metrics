/**
 * lib/oauth.ts — Google OAuth 2.0 helper
 */

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

/** Upper bound for one Google call. Not retried: an auth code is single-use. */
const GOOGLE_TIMEOUT_MS = 8_000;

async function googleFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS) });
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === "TimeoutError") {
      throw new Error("Google sign-in did not respond in time. Please try again.");
    }
    throw error;
  }
}

function httpOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The origin the user is actually on, for the Google redirect URI and for
 * every redirect after sign-in.
 *
 * It used to come only from NEXT_PUBLIC_APP_URL, which is fixed when the app
 * is built. One deployment can be reached on several hosts (the custom domain
 * and the *.vercel.app one), and then the flow started on one host and Google
 * sent the browser back to another: the state cookie, which belongs to the
 * first host, was not there, so sign-in failed with "invalid state". Taking
 * the origin from the request keeps start, callback and session cookies on
 * the same host. Google only returns to redirect URIs registered for the
 * client, so a host that is not registered fails at Google rather than
 * sending the code anywhere else. The configured URL is the fallback when the
 * request carries no usable origin.
 */
export function resolveAppOrigin(requestOrigin?: string, configured: string | undefined = process.env.NEXT_PUBLIC_APP_URL): string {
  return httpOrigin(requestOrigin) ?? httpOrigin(configured) ?? "http://localhost:3000";
}

function getConfig(origin: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const appUrl = resolveAppOrigin(origin);
  const privateKey = process.env.JWT_PRIVATE_KEY;
  const publicKey = process.env.JWT_PUBLIC_KEY;
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.");
  }
  if (!privateKey || !publicKey) {
    throw new Error("JWT_PRIVATE_KEY and JWT_PUBLIC_KEY must be set for token signing.");
  }
  return {
    clientId,
    clientSecret,
    redirectUri: `${appUrl}/api/auth/oauth/callback/google`,
  };
}

export interface GoogleUserInfo {
  sub: string;
  email: string;
  name: string;
  picture: string;
  email_verified: boolean;
}

export function getGoogleAuthUrl(state: string, origin: string): string {
  const { clientId, redirectUri } = getConfig(origin);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    access_type: "offline",
    state,
    prompt: "select_account",
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string, origin: string): Promise<GoogleUserInfo> {
  const { clientId, clientSecret, redirectUri } = getConfig(origin);

  const tokenRes = await googleFetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    const err = await tokenRes.text();
    throw new Error(`Google token exchange failed: ${err}`);
  }

  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const userRes = await googleFetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${access_token}` },
  });

  if (!userRes.ok) throw new Error("Failed to fetch Google user profile.");
  const profile = (await userRes.json()) as GoogleUserInfo;

  // Industry requirement: reject accounts where Google hasn't verified the email
  if (!profile.email_verified) {
    throw new Error("GOOGLE_EMAIL_NOT_VERIFIED");
  }

  return profile;
}
