// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import React from "react";
import {
  __resetCacheForTests,
  fetchResource,
  getCacheOwner,
  getEntry,
} from "@repo/ui/resource-cache";
import {
  __resetResourceFetchForTests,
  getResourceFetch,
  useJsonResource,
} from "@repo/ui/useResource";

const push = vi.fn();
const mockRouter = { push, replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));

import AuthContext, { AuthProvider, useAuth } from "./auth-client";
import { fetchWithRefresh } from "./fetch-with-refresh";

function Probe() {
  const { user, isLoading, logout } = useAuth();
  return (
    <div>
      <span data-testid="user">{isLoading ? "loading" : (user?.id ?? "anonymous")}</span>
      <button type="button" onClick={() => void logout()}>Log out</button>
    </div>
  );
}

function meResponds(user: { id: string } | null) {
  return vi.fn(async (input: string) => {
    if (input === "/api/auth/me") {
      return { ok: true, json: async () => ({ user }) } as unknown as Response;
    }
    return { ok: true, json: async () => ({}) } as unknown as Response;
  });
}

beforeEach(() => {
  __resetCacheForTests();
  __resetResourceFetchForTests();
  push.mockClear();
});

afterEach(() => {
  cleanup();
  __resetResourceFetchForTests();
  vi.unstubAllGlobals();
});

describe("AuthProvider cache scoping", () => {
  it("binds the data cache to the signed-in user on hydration", async () => {
    vi.stubGlobal("fetch", meResponds({ id: "teacher-1" }));
    await act(async () => {
      render(<AuthProvider><Probe /></AuthProvider>);
    });
    expect(screen.getByTestId("user").textContent).toBe("teacher-1");
    expect(getCacheOwner()).toBe("teacher-1");
  });

  it("hydrating a signed-in user does not wipe data already cached for them", async () => {
    await fetchResource("/api/teachers/dashboard", async () => "dashboard");
    vi.stubGlobal("fetch", meResponds({ id: "teacher-1" }));
    await act(async () => {
      render(<AuthProvider><Probe /></AuthProvider>);
    });
    expect(getEntry("/api/teachers/dashboard").data).toBe("dashboard");
  });

  it("marks the cache anonymous when no session resolves", async () => {
    vi.stubGlobal("fetch", meResponds(null));
    await act(async () => {
      render(<AuthProvider><Probe /></AuthProvider>);
    });
    expect(screen.getByTestId("user").textContent).toBe("anonymous");
    expect(getCacheOwner()).toBeNull();
  });

  it("logging out discards every cached response", async () => {
    vi.stubGlobal("fetch", meResponds({ id: "teacher-1" }));
    await act(async () => {
      render(<AuthProvider><Probe /></AuthProvider>);
    });
    await fetchResource("/api/teachers/wallet", async () => ({ balance: 4200 }));
    expect(getEntry("/api/teachers/wallet").data).toEqual({ balance: 4200 });

    await act(async () => {
      screen.getByRole("button", { name: "Log out" }).click();
    });

    expect(getEntry("/api/teachers/wallet").data).toBeUndefined();
    expect(getCacheOwner()).toBeNull();
    expect(push).toHaveBeenCalledWith("/");
  });

  it("a second account cannot read the first account's cached data", async () => {
    vi.stubGlobal("fetch", meResponds({ id: "teacher-1" }));
    const first = await act(async () => render(<AuthProvider><Probe /></AuthProvider>));
    await fetchResource("/api/teachers/earnings", async () => ({ paise: 999 }));
    first!.unmount();

    vi.stubGlobal("fetch", meResponds({ id: "teacher-2" }));
    await act(async () => {
      render(<AuthProvider><Probe /></AuthProvider>);
    });

    expect(getCacheOwner()).toBe("teacher-2");
    expect(getEntry("/api/teachers/earnings").data).toBeUndefined();
  });

  it("registers fetchWithRefresh before first child useJsonResource effect runs", async () => {
    expect(getResourceFetch()).toBeNull();

    let refreshed = false;
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "/api/auth/me") {
        return { ok: true, status: 200, json: async () => ({ user: { id: "teacher-1" } }) } as unknown as Response;
      }
      if (input === "/api/auth/refresh") {
        refreshed = true;
        return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
      }
      if (input === "/api/teachers/dashboard") {
        if (!refreshed) {
          return { ok: false, status: 401, json: async () => ({ message: "Expired" }) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ greeting: "ready" }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    function ChildResource() {
      const r = useJsonResource<{ greeting: string }>("/api/teachers/dashboard");
      return <span data-testid="dash">{r.data?.greeting ?? (r.error ? "err" : "loading")}</span>;
    }

    const view = await act(async () =>
      render(
        <AuthProvider>
          <ChildResource />
        </AuthProvider>
      )
    );

    expect(screen.getByTestId("dash").textContent).toBe("ready");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/auth/refresh")).toBe(true);

    view.unmount();
    expect(getResourceFetch()).toBeNull();
  });

  it("keeps AuthContext.Provider value referentially stable across unrelated parent re-renders", async () => {
    vi.stubGlobal("fetch", meResponds({ id: "teacher-1" }));
    const seenValues: unknown[] = [];
    let memoRenders = 0;

    const MemoConsumer = React.memo(function MemoConsumer() {
      memoRenders++;
      const ctx = React.useContext(AuthContext);
      return <span data-testid="role">{ctx.user?.id ?? "none"}</span>;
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
      if (input === "/api/teachers/parallel-check") {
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
      const r = useJsonResource<{ status: string }>("/api/teachers/parallel-check");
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
      resolveMe({ ok: true, status: 200, json: async () => ({ user: { id: "teacher-1" } }) } as unknown as Response);
    });

    view.unmount();
    expect(getResourceFetch()).toBeNull();
  });

  it("handles StrictMode mount/unmount/remount, stale provider cleanup, and native fetch fallback", async () => {
    let refreshed = false;
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "/api/auth/me") {
        return { ok: true, status: 200, json: async () => ({ user: { id: "teacher-1" } }) } as unknown as Response;
      }
      if (input === "/api/auth/refresh") {
        refreshed = true;
        return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
      }
      if (input === "/api/teachers/strict") {
        if (!refreshed) {
          return { ok: false, status: 401, json: async () => ({}) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ value: "strict-ok" }) } as unknown as Response;
      }
      if (input === "/api/teachers/fallback") {
        return { ok: true, status: 200, json: async () => ({ value: "native-ok" }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    function StrictChild() {
      const r = useJsonResource<{ value: string }>("/api/teachers/strict");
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
      const r = useJsonResource<{ value: string }>("/api/teachers/fallback");
      return <span data-testid="fallback">{r.data?.value ?? "loading"}</span>;
    }

    fetchMock.mockClear();
    await act(async () => {
      render(<FallbackChild />);
    });
    expect(screen.getByTestId("fallback").textContent).toBe("native-ok");
    expect(fetchMock).toHaveBeenCalledWith("/api/teachers/fallback", { credentials: "include" });
  });
});
