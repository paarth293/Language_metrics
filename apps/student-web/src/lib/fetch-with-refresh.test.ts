import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// fetchWithRefresh must tell a rejected refresh (real sign-out) apart from an
// outage (503/500/network): only the first may sign the user out.

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("student fetchWithRefresh", () => {
  let target: EventTarget;
  let fetchMock: ReturnType<typeof vi.fn<FetchFn>>;

  beforeEach(() => {
    vi.resetModules();
    target = new EventTarget();
    vi.stubGlobal("window", target);
    fetchMock = vi.fn<FetchFn>();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("retries the original request after a successful refresh", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(401, { code: "TOKEN_EXPIRED" })) // original
      .mockResolvedValueOnce(jsonResponse(200, { ok: true })) // refresh
      .mockResolvedValueOnce(jsonResponse(200, { user: { id: "u1" } })); // retry

    const { fetchWithRefresh } = await import("./fetch-with-refresh");
    const res = await fetchWithRefresh("/api/auth/me");

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/auth/refresh");
  });

  it("announces a sign-out only when the refresh token is rejected", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(401))
      .mockResolvedValueOnce(jsonResponse(401, { message: "Invalid refresh token." }));
    const expired = vi.fn();
    target.addEventListener("lm:session-expired", expired);

    const { fetchWithRefresh, SESSION_EXPIRED_EVENT } = await import("./fetch-with-refresh");
    expect(SESSION_EXPIRED_EVENT).toBe("lm:session-expired");
    const res = await fetchWithRefresh("/api/auth/me");

    expect(res.status).toBe(401);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it("reports a 503 and does not sign out when the auth service is down", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(401))
      .mockResolvedValueOnce(new Response("down", { status: 503, headers: { "Retry-After": "3" } }));
    const expired = vi.fn();
    target.addEventListener("lm:session-expired", expired);

    const { fetchWithRefresh } = await import("./fetch-with-refresh");
    const res = await fetchWithRefresh("/api/auth/me");

    expect(res.status).toBe(503);
    expect(expired).not.toHaveBeenCalled();
  });

  it("treats a network failure during refresh as an outage, not a sign-out", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(401))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const expired = vi.fn();
    target.addEventListener("lm:session-expired", expired);

    const { fetchWithRefresh } = await import("./fetch-with-refresh");
    const res = await fetchWithRefresh("/api/auth/me");

    expect(res.status).toBe(503);
    expect(expired).not.toHaveBeenCalled();
  });
});
