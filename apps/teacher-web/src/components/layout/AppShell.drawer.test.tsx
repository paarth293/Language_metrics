// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { AppShell } from "./AppShell";
import type { User } from "@/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/teacher/dashboard",
}));

const authState = { user: null as User | null, isLoading: false, refreshUser: vi.fn(), logout: vi.fn() };
vi.mock("@/lib/auth-client", () => ({ useAuth: () => authState }));
vi.mock("@/components/ThemeProvider", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const navItems = [
  { label: "Dashboard", href: "/teacher/dashboard", icon: () => null, section: "Teaching" },
  { label: "Schedule", href: "/teacher/schedule", icon: () => null, section: "Teaching" },
];

function signIn(role: "TEACHER" | "STUDENT") {
  authState.user = { id: "u1", name: "Test User", email: "u@example.com", role, onboardingComplete: true, profile: { status: "APPROVED" } } as unknown as User;
}

function renderShell(role: "TEACHER" | "STUDENT" = "TEACHER") {
  signIn(role);
  return render(
    <AppShell navItems={navItems} requiredRole={role}>
      <h1>Page</h1>
    </AppShell>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // The drawer's focus trap only engages below the lg breakpoint.
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ unreadCount: 0 }), { status: 200 })));
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
  vi.unstubAllGlobals();
});

describe("AppShell mobile drawer", () => {
  it("is hidden from the keyboard and screen readers while closed", async () => {
    const { container } = await act(async () => renderShell());
    const aside = container.querySelector("aside")!;
    expect(aside.className).toContain("invisible");
    expect(aside.className).toContain("-translate-x-full");
  });

  it("opens, locks page scroll, then Escape closes it, restores scroll and returns focus to the menu button", async () => {
    const { container } = await act(async () => renderShell());
    const menu = screen.getByRole("button", { name: "Open navigation menu" });
    menu.focus();
    fireEvent.click(menu);

    const aside = container.querySelector("aside")!;
    expect(aside.className).not.toContain("invisible");
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(aside.className).toContain("invisible");
    expect(document.body.style.overflow).not.toBe("hidden");
    expect(document.activeElement).toBe(menu);
  });

  it("moves focus into the drawer on open and wraps Tab inside it", async () => {
    const { container } = await act(async () => renderShell());
    const menu = screen.getByRole("button", { name: "Open navigation menu" });
    menu.focus();
    fireEvent.click(menu);

    // Focus moves on the next frame (the drawer is still visibility:hidden in the frame it opens).
    const close = screen.getByRole("button", { name: "Close navigation menu" });
    await waitFor(() => expect(document.activeElement).toBe(close));

    // Tab from outside the drawer is pulled back in rather than reaching the covered page.
    menu.focus();
    fireEvent.keyDown(menu, { key: "Tab" });
    expect(container.querySelector("aside")!.contains(document.activeElement)).toBe(true);

    const focusables = Array.from(container.querySelectorAll<HTMLElement>("aside a[href], aside button:not([disabled])"));
    const last = focusables[focusables.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(focusables[0]);

    focusables[0]!.focus();
    fireEvent.keyDown(focusables[0]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("closes when the backdrop is clicked", async () => {
    const { container } = await act(async () => renderShell());
    fireEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    const backdrop = container.querySelector('div[aria-hidden="true"].fixed')!;
    fireEvent.click(backdrop);
    expect(container.querySelector("aside")!.className).toContain("invisible");
  });
});

describe("AppShell landmarks and portal scope", () => {
  it("offers a skip link that targets the main landmark", async () => {
    const { container } = await act(async () => renderShell());
    const skip = screen.getByRole("link", { name: "Skip to main content" });
    expect(skip.getAttribute("href")).toBe("#main-content");
    expect(container.querySelector("main#main-content")).not.toBeNull();
  });

  it("marks only the teacher portal for the teacher surface tokens", async () => {
    const teacher = await act(async () => renderShell("TEACHER"));
    expect(teacher.container.querySelector(".app-shell")!.getAttribute("data-portal")).toBe("teacher");
    cleanup();
    const student = await act(async () => renderShell("STUDENT"));
    expect(student.container.querySelector(".app-shell")!.hasAttribute("data-portal")).toBe(false);
  });

  it("marks the current page in the navigation", async () => {
    await act(async () => renderShell());
    const current = screen.getAllByRole("link", { name: "Dashboard" }).find((a) => a.getAttribute("aria-current") === "page");
    expect(current).toBeTruthy();
    expect(screen.getByRole("link", { name: "Schedule" }).getAttribute("aria-current")).toBeNull();
  });
});
