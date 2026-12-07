// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithRefresh, SESSION_EXPIRED_EVENT } from "./fetch-with-refresh";

const reply = (status: number) => new Response("{}", { status });

function mockFetch(handler: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(handler(String(input))));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const refreshCalls = (fetchMock: ReturnType<typeof mockFetch>) =>
  fetchMock.mock.calls.filter(([url]) => url === "/api/auth/refresh").length;

afterEach(() => vi.unstubAllGlobals());

describe("fetchWithRefresh", () => {
  it("passes through a response that is not a 401", async () => {
    const fetchMock = mockFetch(() => reply(200));
    expect((await fetchWithRefresh("/api/payments/create-order")).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refreshes an expired session and retries the request", async () => {
    let expired = true;
    const fetchMock = mockFetch((url) => {
      if (url === "/api/auth/refresh") { expired = false; return reply(200); }
      return reply(expired ? 401 : 200);
    });
    expect((await fetchWithRefresh("/api/payments/create-order", { method: "POST" })).status).toBe(200);
    expect(refreshCalls(fetchMock)).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("returns the 401 when the refresh is denied", async () => {
    const fetchMock = mockFetch(() => reply(401));
    expect((await fetchWithRefresh("/api/payments/create-order")).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("announces the end of the session when the refresh is denied", async () => {
    mockFetch(() => reply(401));
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    try {
      await fetchWithRefresh("/api/teachers/dashboard");
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    }
  });

  it("reports a temporary refresh failure as 503 without announcing a sign-out", async () => {
    mockFetch((url) => reply(url === "/api/auth/refresh" ? 503 : 401));
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    try {
      const res = await fetchWithRefresh("/api/teachers/dashboard");
      expect(res.status).toBe(503);
      expect(res.headers.get("Retry-After")).toBe("3");
      expect(onExpired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    }
  });

  it("treats an unreachable refresh endpoint as unavailable, not as a sign-out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        String(input) === "/api/auth/refresh" ? Promise.reject(new TypeError("network")) : Promise.resolve(reply(401))
      )
    );
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    try {
      expect((await fetchWithRefresh("/api/teachers/dashboard")).status).toBe(503);
      expect(onExpired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    }
  });

  it("sends one refresh for parallel 401s, since a reused refresh token signs the user out", async () => {
    let expired = true;
    let finishRefresh!: () => void;
    const fetchMock = mockFetch((url) => {
      if (url !== "/api/auth/refresh") return reply(expired ? 401 : 200);
      return new Promise((resolve) => { finishRefresh = () => { expired = false; resolve(reply(200)); }; });
    });
    const both = Promise.all([fetchWithRefresh("/a"), fetchWithRefresh("/b")]);
    await vi.waitFor(() => expect(refreshCalls(fetchMock)).toBe(1));
    finishRefresh();
    expect((await both).map((r) => r.status)).toEqual([200, 200]);
    expect(refreshCalls(fetchMock)).toBe(1);
  });
});
