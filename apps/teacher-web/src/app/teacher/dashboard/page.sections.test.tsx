// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup, fireEvent, screen } from "@testing-library/react";
import { __resetCacheForTests } from "@repo/ui/resource-cache";
import TeacherDashboard from "./page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/teacher/dashboard",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function payload(extra: Record<string, unknown> = {}) {
  const month = (back: number) => new Date(new Date().getFullYear(), new Date().getMonth() - back, 1).toISOString();
  return {
    profile: { name: "Priya Sharma", status: "APPROVED", hasAvatar: true, hasBio: true },
    stats: { activeStudents: 5, pendingBookings: 2, classesTaught: 10, averageRating: 4.5, totalReviews: 2, monthEarnings: 200000, availabilitySlots: 4 },
    weekSessions: [],
    nextSession: null,
    recentBookings: [{ id: "b1", status: "PENDING", type: "TRIAL", amount: 40000, createdAt: iso(30), name: "Nina Gomez", avatarUrl: null }],
    earningsTrend: [5, 4, 3, 2, 1, 0].map((back, i) => ({ monthStart: month(back), earnings: i === 5 ? 200000 : 100000, bookings: 3 })),
    recentReviews: [{ id: "r1", rating: 5, comment: "Wonderful teacher", createdAt: iso(500), name: "Asha Rao", avatarUrl: null }],
    ratingBreakdown: { "5": 1, "4": 1 },
    unreadNotifications: 3,
    notifications: [{ id: "n1", type: "PAYMENT_UPDATE", title: "Payout released", message: "₹4,500 sent", isRead: false, createdAt: iso(10) }],
    ...extra,
  };
}

describe("TeacherDashboard sections", () => {
  let urls: string[] = [];

  function mockFetch(body: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        urls.push(url);
        return { ok: true, json: async () => body };
      })
    );
  }

  beforeEach(() => {
    __resetCacheForTests();
    urls = [];
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("asks for earlier months on the teacher's local edges", async () => {
    mockFetch(payload());
    await act(async () => void render(<TeacherDashboard />));
    const params = new URL(urls[0]!, "http://x").searchParams;
    expect(params.get("tzOffset")).toBe(String(-new Date().getTimezoneOffset()));
  });

  it("shows earnings, reviews, the action center and the activity tabs", async () => {
    mockFetch(payload());
    await act(async () => void render(<TeacherDashboard />));

    expect(screen.getByRole("heading", { name: "Earnings" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Earnings by month" }).children.length).toBe(6);
    expect(screen.getByRole("heading", { name: "Student feedback" })).toBeTruthy();
    expect(screen.getByText("Wonderful teacher")).toBeTruthy();
    expect(screen.getByText("Pending bookings")).toBeTruthy();
    expect(screen.getByText("Nina Gomez")).toBeTruthy();

    // Notifications are one tab away and carry the unread count.
    expect(screen.queryByText("Payout released")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Notifications/ }));
    expect(screen.getByText("Payout released")).toBeTruthy();
    expect(screen.queryByText("Nina Gomez")).toBeNull();
  });

  it("still renders when an older payload lacks the newer fields", async () => {
    const old = payload();
    for (const k of ["earningsTrend", "recentReviews", "ratingBreakdown", "unreadNotifications", "notifications"]) delete (old as Record<string, unknown>)[k];
    mockFetch(old);
    await act(async () => void render(<TeacherDashboard />));
    expect(screen.getByText("Earnings will appear here.")).toBeTruthy();
    expect(screen.getByText("Active students")).toBeTruthy();
  });

  it("walks through the week with the day buttons", async () => {
    const start = new Date();
    start.setHours(15, 0, 0, 0);
    const end = new Date(start);
    end.setMinutes(50);
    mockFetch(
      payload({
        weekSessions: [
          {
            id: "s1",
            status: "SCHEDULED",
            scheduledStart: start.toISOString(),
            scheduledEnd: end.toISOString(),
            booking: { id: "b", status: "CONFIRMED", type: "REGULAR" },
            student: { userId: "u", name: "Kabir Shah", avatarUrl: null, proficiencyLevel: "B1" },
          },
        ],
      })
    );
    await act(async () => void render(<TeacherDashboard />));
    // Today is selected by default, so its class is listed.
    expect(screen.getAllByText("Kabir Shah").length).toBeGreaterThan(0);
    const pressed = screen.getAllByRole("button", { pressed: true });
    expect(pressed.length).toBe(1);
  });
});
