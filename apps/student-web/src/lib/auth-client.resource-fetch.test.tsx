// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { __resetCacheForTests } from "@repo/ui/resource-cache";
import {
  __resetResourceFetchForTests,
  getResourceFetch,
  useJsonResource,
} from "@repo/ui/useResource";

const push = vi.fn();
const replace = vi.fn();
const mockRouter = { push, replace, refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));

import AuthContext, { AuthProvider } from "./auth-client";
import { fetchWithRefresh } from "./fetch-with-refresh";

beforeEach(() => {
  __resetCacheForTests();
  __resetResourceFetchForTests();
  push.mockClear();
  replace.mockClear();
});

afterEach(() => {
  cleanup();
  __resetResourceFetchForTests();
  vi.unstubAllGlobals();
});

describe("student-web AuthProvider resource-fetch registration & context stability", () => {
  it("registers fetchWithRefresh before first child useJsonResource effect runs without module-import side effects", async () => {
    expect(getResourceFetch()).toBeNull();

    let refreshed = false;
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "/api/auth/me") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ user: { id: "student-1", role: "STUDENT", emailVerified: true } }),
        } as unknown as Response;
      }
      if (input === "/api/auth/refresh") {
        refreshed = true;
        return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
      }
      if (input === "/api/students/dashboard") {
        if (!refreshed) {
          return { ok: false, status: 401, json: async () => ({ message: "Expired" }) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ stats: { coinBalance: 42 } }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    function ChildDashboard() {
      const r = useJsonResource<{ stats: { coinBalance: number } }>("/api/students/dashboard");
      return (
        <span data-testid="coins">
          {r.data ? String(r.data.stats.coinBalance) : r.error ? "err" : "loading"}
        </span>
      );
    }

    const view = await act(async () =>
      render(
        <AuthProvider>
          <ChildDashboard />
        </AuthProvider>
      )
    );

    // If raw global fetch had been used instead of fetchWithRefresh, 401 would fail permanently.
    expect(screen.getByTestId("coins").textContent).toBe("42");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/auth/refresh")).toBe(true);

    view.unmount();
    expect(getResourceFetch()).toBeNull();
  });

  it("keeps AuthContext.Provider value referentially stable across unrelated parent re-renders", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ user: { id: "student-1" } }),
      }) as unknown as Response)
    );

    const seenValues: unknown[] = [];
    let memoRenders = 0;

    const MemoConsumer = React.memo(function MemoConsumer() {
      memoRenders++;
      const ctx = React.useContext(AuthContext);
      return <span data-testid="uid">{ctx.user?.id ?? "none"}</span>;
    });

    function PlainObserver() {
      seenValues.push(React.useContext(AuthContext));
      return null;
    }

    const view = await act(async () =>
      render(
        <AuthProvider>
          <MemoConsumer />
          <PlainObserver />
        </AuthProvider>
      )
    );
    const settledCount = seenValues.length;
    const settledMemoRenders = memoRenders;
    const stableRef = seenValues[settledCount - 1];

    await act(async () => {
      view.rerender(
        <AuthProvider>
          <MemoConsumer />
          <PlainObserver />
        </AuthProvider>
      );
    });

    expect(seenValues.length).toBeGreaterThan(settledCount);
    expect(seenValues[seenValues.length - 1]).toBe(stableRef);
    expect(memoRenders).toBe(settledMemoRenders);
  });

  it("exposes fetchWithRefresh before child passive effects run even while /api/auth/me is pending", async () => {
    let resolveMe!: (r: Response) => void;
    const mePromise = new Promise<Response>((res) => {
      resolveMe = res;
    });

    let refreshed = false;
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "/api/auth/me") return mePromise;
      if (input === "/api/auth/refresh") {
        refreshed = true;
        return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
      }
      if (input === "/api/students/parallel-check") {
        if (!refreshed) {
          return { ok: false, status: 401, json: async () => ({ message: "Expired" }) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ status: "ok" }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    let fetcherSeenInChildEffect: unknown = null;
    function ChildProbe() {
      React.useEffect(() => {
        fetcherSeenInChildEffect = getResourceFetch();
      }, []);
      const r = useJsonResource<{ status: string }>("/api/students/parallel-check");
      return <span data-testid="parallel">{r.data?.status ?? "loading"}</span>;
    }

    const view = await act(async () =>
      render(
        <AuthProvider>
          <ChildProbe />
        </AuthProvider>
      )
    );

    expect(fetcherSeenInChildEffect).toBe(fetchWithRefresh);
    expect(screen.getByTestId("parallel").textContent).toBe("ok");

    await act(async () => {
      resolveMe({
        ok: true,
        status: 200,
        json: async () => ({ user: { id: "student-1", role: "STUDENT", emailVerified: true } }),
      } as unknown as Response);
    });

    view.unmount();
    expect(getResourceFetch()).toBeNull();
  });

  it("handles StrictMode mount/unmount/remount, stale provider cleanup, and native fetch fallback", async () => {
    let refreshed = false;
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "/api/auth/me") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ user: { id: "student-1", role: "STUDENT", emailVerified: true } }),
        } as unknown as Response;
      }
      if (input === "/api/auth/refresh") {
        refreshed = true;
        return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
      }
      if (input === "/api/students/strict") {
        if (!refreshed) {
          return { ok: false, status: 401, json: async () => ({}) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ value: "strict-ok" }) } as unknown as Response;
      }
      if (input === "/api/students/fallback") {
        return { ok: true, status: 200, json: async () => ({ value: "native-ok" }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    function StrictChild() {
      const r = useJsonResource<{ value: string }>("/api/students/strict");
      return <span data-testid="strict">{r.data?.value ?? "loading"}</span>;
    }

    // 1. React.StrictMode remount preserves registration before child passive effects
    const strictView = await act(async () =>
      render(
        <React.StrictMode>
          <AuthProvider>
            <StrictChild />
          </AuthProvider>
        </React.StrictMode>
      )
    );
    expect(screen.getByTestId("strict").textContent).toBe("strict-ok");
    expect(getResourceFetch()).toBe(fetchWithRefresh);
    strictView.unmount();
    expect(getResourceFetch()).toBeNull();

    // 2. Overlapping provider mount: unmounting older provider does not clear newer provider
    const first = await act(async () => render(<AuthProvider><div /></AuthProvider>));
    const second = await act(async () => render(<AuthProvider><div /></AuthProvider>));
    expect(getResourceFetch()).toBe(fetchWithRefresh);

    first.unmount();
    expect(getResourceFetch()).toBe(fetchWithRefresh);

    second.unmount();
    expect(getResourceFetch()).toBeNull();

    // 3. No provider mounted: falls back directly to native global fetch
    function FallbackChild() {
      const r = useJsonResource<{ value: string }>("/api/students/fallback");
      return <span data-testid="fallback">{r.data?.value ?? "loading"}</span>;
    }

    fetchMock.mockClear();
    await act(async () => {
      render(<FallbackChild />);
    });
    expect(screen.getByTestId("fallback").textContent).toBe("native-ok");
    expect(fetchMock).toHaveBeenCalledWith("/api/students/fallback", { credentials: "include" });
  });
});
