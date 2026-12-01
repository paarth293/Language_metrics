// Admin access tokens expire after 15 minutes; coalesce concurrent 401 refreshes
// and background keepalives so open dashboard tabs stay signed in seamlessly.

let refreshing: Promise<"ok" | "expired" | "error"> | null = null;

export function refreshAdminSession(): Promise<"ok" | "expired" | "error"> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "include" })
    .then(
      (res) => {
        if (res.ok) return "ok";
        if (res.status === 401 || res.status === 403) return "expired";
        return "error";
      },
      () => "error" as const
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function fetchWithRefresh(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, { credentials: "include", ...init });
  if (res.status !== 401) return res;
  const outcome = await refreshAdminSession();
  return outcome === "ok" ? fetch(input, { credentials: "include", ...init }) : res;
}
