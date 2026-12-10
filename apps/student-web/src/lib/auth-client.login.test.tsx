// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import React, { useContext } from "react";
import { __resetCacheForTests } from "@repo/ui/resource-cache";
import { __resetResourceFetchForTests } from "@repo/ui/useResource";

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace, refresh: vi.fn() }) }));

import AuthContext, { AuthProvider } from "./auth-client";

type Login = (email: string, password: string, role?: "STUDENT") => Promise<{ success: boolean; message?: string }>;

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

/** Renders the provider and hands back its login(). /api/auth/me answers "signed out". */
async function setup(loginResponse: (init?: RequestInit) => Promise<Response>): Promise<Login> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => (input === "/api/auth/login" ? loginResponse(init) : json(401, {}))),
  );
  let login: Login | null = null;
  function Grab() {
    login = (useContext(AuthContext) as unknown as { login: Login }).login;
    return null;
  }
  await act(async () => {
    render(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
  });
  return login!;
}

beforeEach(() => {
  __resetCacheForTests();
  __resetResourceFetchForTests();
  push.mockClear();
  replace.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("student login", () => {
  it("signs a student in and goes to the dashboard", async () => {
    const login = await setup(async () => json(200, { user: { id: "s1", role: "STUDENT", emailVerified: true } }));
    await expect(login("a@b.test", "pw", "STUDENT")).resolves.toEqual({ success: true });
    expect(push).toHaveBeenCalledWith("/dashboard");
  });

  it("explains an unverified email instead of showing the raw code", async () => {
    const login = await setup(async () => json(403, { message: "UNVERIFIED_EMAIL" }));
    const outcome = await login("a@b.test", "pw", "STUDENT");
    expect(outcome.success).toBe(false);
    expect(outcome.message).toMatch(/verify your email/i);
    expect(outcome.message).not.toContain("UNVERIFIED_EMAIL");
  });

  it("reports a failure, not success, when a 200 carries no user", async () => {
    const login = await setup(async () => json(200, {}));
    expect((await login("a@b.test", "pw", "STUDENT")).success).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it("gives up on a hung server after 20 s with a clear message", async () => {
    const login = await setup(
      (init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    vi.useFakeTimers();
    const pending = login("a@b.test", "pw", "STUDENT");
    await vi.advanceTimersByTimeAsync(19_999);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const outcome = await pending;
    expect(outcome.success).toBe(false);
    expect(outcome.message).toMatch(/taking too long/i);
  });

  it("does not depend on AbortSignal.timeout (missing on iOS 15 Safari)", async () => {
    const original = AbortSignal.timeout;
    // @ts-expect-error simulate an older browser
    delete AbortSignal.timeout;
    try {
      const login = await setup(async () => json(200, { user: { id: "s1", role: "STUDENT", emailVerified: true } }));
      await expect(login("a@b.test", "pw", "STUDENT")).resolves.toEqual({ success: true });
    } finally {
      AbortSignal.timeout = original;
    }
  });
});
