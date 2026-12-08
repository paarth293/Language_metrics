/**
 * What to tell a client when refreshing a session fails for a reason that is
 * not "your session is invalid".
 *
 * A refresh can fail because the credentials are bad (401/403, handled where
 * it happens: cookies cleared, user sent to log in) or because something we
 * depend on is down. Only the second is covered here, and it must not sign
 * anyone out: the cookies are left alone and the client is told when it may try
 * again. A bug of our own is reported as 500, not as an outage, so it is not
 * retried as though waiting would help.
 */
import { isTransientDbError } from "@repo/database";
import { SessionStoreUnavailableError } from "@/lib/redis-session";

export interface AuthFailure {
  status: 503 | 500;
  code: "AUTH_UNAVAILABLE" | "INTERNAL_ERROR";
  message: string;
  /** Seconds to wait before trying again; present only for a temporary outage. */
  retryAfterSeconds?: number;
}

const RETRY_AFTER_SECONDS = 3;

export function classifyAuthFailure(error: unknown): AuthFailure {
  if (error instanceof SessionStoreUnavailableError || isTransientDbError(error)) {
    return {
      status: 503,
      code: "AUTH_UNAVAILABLE",
      message: "Authentication service temporarily unavailable. Please retry.",
      retryAfterSeconds: RETRY_AFTER_SECONDS,
    };
  }
  return {
    status: 500,
    code: "INTERNAL_ERROR",
    message: "Something went wrong while checking your session. Please try again.",
  };
}

export function authFailureHeaders(failure: AuthFailure): Record<string, string> {
  return {
    "Cache-Control": "no-store",
    ...(failure.retryAfterSeconds ? { "Retry-After": String(failure.retryAfterSeconds) } : {}),
  };
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/**
 * A page for a browser that navigated here and would otherwise see bare text.
 * It offers one button that the person presses, so nothing retries by itself
 * and a prolonged outage cannot become a refresh loop. `retryPath` must already
 * be a same-site path.
 */
export function authFailurePage(failure: AuthFailure, retryPath: string): string {
  const heading = failure.status === 503 ? "We can't check your session right now" : "Something went wrong";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(heading)}</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#fafafa;color:#1f2937}main{max-width:26rem;padding:2rem;text-align:center}a{display:inline-block;margin-top:1rem;padding:.6rem 1.2rem;border-radius:.5rem;background:#2563eb;color:#fff;text-decoration:none}</style>
</head>
<body>
<main role="alert">
<h1>${escapeHtml(heading)}</h1>
<p>${escapeHtml(failure.message)} You have not been signed out.</p>
<a href="${escapeHtml(retryPath)}">Try again</a>
</main>
</body>
</html>`;
}
