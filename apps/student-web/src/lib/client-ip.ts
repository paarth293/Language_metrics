/**
 * The caller's IP address, for rate limiting.
 *
 * X-Forwarded-For is a list that the client can pre-fill with anything; only
 * the entries appended by our own proxies can be trusted.
 *
 * - On Vercel the edge overwrites `x-real-ip` and `x-forwarded-for` with the
 *   connecting address, so those are used as they are.
 * - Elsewhere, the entry TRUSTED_PROXY_HOPS from the right is used (default 1:
 *   one reverse proxy in front of the app).
 */
export function clientIp(request: { headers: Headers }): string {
  const { headers } = request;

  if (process.env.VERCEL) {
    const real = headers.get("x-real-ip")?.trim();
    if (real) return real;
  }

  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (chain.length === 0) return "unknown";

  const configured = Number(process.env.TRUSTED_PROXY_HOPS);
  const hops = Number.isInteger(configured) && configured >= 1 ? configured : 1;
  return chain[Math.max(0, chain.length - hops)]!;
}
