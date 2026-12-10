/**
 * Connection settings for `next dev` only.
 *
 * DATABASE_URL points at Supabase's transaction pooler with
 * connection_limit=1. That suits a deployed instance, which handles one request
 * at a time close to the database. A local dev server is the opposite: one
 * process serves every request, so they all queue on that single connection,
 * and pgbouncer=true adds BEGIN / DEALLOCATE ALL / COMMIT round trips around
 * each query. Measured from a dev machine: ~250 ms per query and ~4.2 s for 12
 * concurrent ones, against ~45 ms and 0.2-0.4 s on the session pooler with
 * three connections.
 *
 * So in development the same host, user and password are used on the session
 * pooler (port 5432) with a small pool. Three is deliberately low: session
 * connections are held open, and the project's pool is shared with every other
 * client of that database, production included.
 *
 * Returns undefined (use DATABASE_URL exactly as written) outside development,
 * for anything that is not a Supabase transaction pooler URL, or when
 * DEV_DB_SESSION_POOLER=false.
 */
export function devDatasourceUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env.NODE_ENV !== "development") return undefined;
  if (env.DEV_DB_SESSION_POOLER === "false") return undefined;
  const raw = env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!url.hostname.endsWith(".pooler.supabase.com") || url.port !== "6543") return undefined;
    url.port = "5432";
    url.searchParams.delete("pgbouncer");
    url.searchParams.set("connection_limit", "3");
    if (!url.searchParams.has("pool_timeout")) url.searchParams.set("pool_timeout", "20");
    return url.toString();
  } catch {
    return undefined;
  }
}
