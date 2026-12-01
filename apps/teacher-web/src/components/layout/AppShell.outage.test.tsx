// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { __resetCacheForTests } from "@repo/ui/resource-cache";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }),
  usePathname: () => "/teacher/dashboard",
}));

import { AuthProvider } from "@/lib/auth-client";
import { AppShell } from "@/components/layout/AppShell";
import { ThemeProvider } from "@/components/ThemeProvider";

const navItems = [{ label: "Dashboard", href: "/teacher/dashboard", icon: () => null }];

beforeEach(() => {
  __resetCacheForTests();
  replace.mockClear();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AppShell + AuthProvider outage resilience", () => {
  it("shows a retry screen and does not redirect to /login on 503", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "Unavailable" }), { status: 503 }))
    );

    await act(async () => {
      render(
        <ThemeProvider>
          <AuthProvider>
            <AppShell navItems={navItems} requiredRole="TEACHER">
              <div>secret</div>
            </AppShell>
          </AuthProvider>
        </ThemeProvider>
      );
    });

    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
    expect(screen.queryByText("secret")).toBeNull();
  });
});
