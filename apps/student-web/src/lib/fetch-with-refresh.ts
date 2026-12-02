// Access tokens expire after 15 minutes, so an open tab can get a 401 before
// a page navigation triggers proxy silent-refresh. Refresh once and retry.

let refreshing: Promise<boolean> | null = null;

/**
 * Coalesce concurrent 401s inside the same tab into a single POST /api/auth/refresh.
 */
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "include" })
    .then((res) => res.ok, () => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function fetchWithRefresh(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, { credentials: "include", ...init });
  if (res.status !== 401) return res;
  return (await refreshSession()) ? fetch(input, { credentials: "include", ...init }) : res;
}
