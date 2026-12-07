// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import React from "react";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }),
}));

import { AuthProvider, useAuth, useRedirectIfSignedIn } from "./auth-client";
import { SESSION_EXPIRED_EVENT } from "./fetch-with-refresh";

function LoginPageProbe() {
  const redirecting = useRedirectIfSignedIn();
  return <span data-testid="state">{redirecting ? "redirecting" : "form"}</span>;
}

function meResponds(user: { id: string; role: string; emailVerified?: boolean } | null) {
  return vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ user }) }) as unknown as Response);
}

async function mountOn(url: string, user: { id: string; role: string; emailVerified?: boolean } | null) {
  window.history.pushState({}, "", url);
  vi.stubGlobal("fetch", meResponds(user && { emailVerified: true, ...user }));
  await act(async () => {
    render(<AuthProvider><LoginPageProbe /></AuthProvider>);
  });
}

beforeEach(() => replace.mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function UserProbe() {
  const { user, isLoading } = useAuth();
  return <span data-testid="user">{isLoading ? "loading" : (user?.id ?? "anonymous")}</span>;
}

describe("session expiry announcement", () => {
  it("signs the client out when fetchWithRefresh reports that the refresh was denied", async () => {
    vi.stubGlobal("fetch", meResponds({ id: "t1", role: "TEACHER" }));
    await act(async () => {
      render(<AuthProvider><UserProbe /></AuthProvider>);
    });
    expect(screen.getByTestId("user").textContent).toBe("t1");

    await act(async () => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    expect(screen.getByTestId("user").textContent).toBe("anonymous");
  });
});

describe("useRedirectIfSignedIn", () => {
  it("leaves a guest on the form", async () => {
    await mountOn("/login/teacher", null);
    expect(screen.getByTestId("state").textContent).toBe("form");
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends an already signed-in teacher to the page they asked for", async () => {
    await mountOn("/login/teacher?next=%2Fteacher%2Fstudents", { id: "t1", role: "TEACHER" });
    expect(screen.getByTestId("state").textContent).toBe("redirecting");
    expect(replace).toHaveBeenCalledWith("/teacher/students");
  });

  it("keeps an unverified account on the login page, since the protected pages would only bounce it back", async () => {
    await mountOn("/login/teacher", { id: "t1", role: "TEACHER", emailVerified: false });
    expect(screen.getByTestId("state").textContent).toBe("form");
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not navigate an admin into the separate admin app just for visiting a login page", async () => {
    await mountOn("/login", { id: "a1", role: "ADMIN" });
    expect(screen.getByTestId("state").textContent).toBe("form");
    expect(replace).not.toHaveBeenCalled();
  });

  it("falls back to the dashboard when there is no next", async () => {
    await mountOn("/login/teacher", { id: "t1", role: "TEACHER" });
    expect(replace).toHaveBeenCalledWith("/teacher/dashboard");
  });

  it("ignores a next that points at another portal or off-site", async () => {
    await mountOn("/login/student?next=%2Fteacher%2Fdashboard", { id: "s1", role: "STUDENT" });
    expect(replace).toHaveBeenLastCalledWith("/student/dashboard");

    cleanup();
    replace.mockClear();
    await mountOn("/login/teacher?next=https%3A%2F%2Fevil.example", { id: "t1", role: "TEACHER" });
    expect(replace).toHaveBeenLastCalledWith("/teacher/dashboard");
  });
});
