// Access tokens expire after 15 minutes, so an open tab can get a 401 before
// a page navigation triggers proxy silent-refresh. Refresh once and retry.

/** Dispatched on `window` when the refresh itself is rejected, i.e. the session is really over. */
export const SESSION_EXPIRED_EVENT = "lm:session-expired";

type RefreshOutcome = "refreshed" | "denied" | "unavailable";

let refreshing: Promise<RefreshOutcome> | null = null;

/**
 * One refresh at a time: the refresh route rotates the session and treats a
 * reused refresh token as theft, so parallel refreshes would sign the user out.
 *
 * "denied" (401/403) means the refresh token is missing, invalid, revoked or
 * the account is suspended. Anything else that fails (503 outage, 500, network
 * error) is "unavailable": the session may still be valid, so it must not be
 * reported as a sign-out.
 */
function refreshSession(): Promise<RefreshOutcome> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "include" })
    .then(
      (res): RefreshOutcome =>
        res.ok ? "refreshed" : res.status === 401 || res.status === 403 ? "denied" : "unavailable",
      (): RefreshOutcome => "unavailable"
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function fetchWithRefresh(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, { credentials: "include", ...init });
  if (res.status !== 401) return res;

  const outcome = await refreshSession();
  if (outcome === "refreshed") return fetch(input, { credentials: "include", ...init });

  if (outcome === "denied") {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    return res;
  }

  // The auth service could not be reached, so we cannot tell whether the
  // session is still good. Report that honestly instead of a misleading 401.
  return new Response(JSON.stringify({ message: "Authentication service temporarily unavailable. Please retry." }), {
    status: 503,
    headers: { "Content-Type": "application/json", "Retry-After": "3" },
  });
}
