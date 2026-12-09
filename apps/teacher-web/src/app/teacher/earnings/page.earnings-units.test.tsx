// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import React from "react";

const mocks = vi.hoisted(() => ({ resources: {} as Record<string, unknown>, urls: [] as string[] }));

vi.mock("@repo/ui/useResource", () => ({
  useJsonResource: (url: string | null) => {
    if (url) mocks.urls.push(url);
    return mocks.resources[(url ?? "").split("?")[0]!];
  },
}));
vi.mock("@repo/ui/useStickyState", () => ({ useStickyState: () => ["earnings", vi.fn()] }));
vi.mock("@repo/ui/StaleDataNotice", () => ({ StaleDataNotice: () => null }));
vi.mock("@/lib/fetch-with-refresh", () => ({ fetchWithRefresh: vi.fn() }));

import EarningsPage from "./page";

/** The balance card's label, not the identically named filter option. */
const cardLabel = (text: string) => screen.getAllByText(text).find((el) => el.tagName === "DIV");

const resource = (data: unknown) => ({ data, isLoading: false, isStale: false, updatedAt: null, refetch: vi.fn() });

const earnings = {
  summary: {
    totalEarnings: 700,
    totalCommission: 300,
    totalStudentPayments: 1000,
    totalClasses: 1,
    thisMonth: { earnings: 700, classes: 1 },
    thisWeek: { earnings: 700, classes: 1 },
    today: { earnings: 0, classes: 0 },
  },
  balances: {
    totalEarned: 700,
    pending: 350,
    available: 350,
    paidOut: 0,
    overpaid: 0,
    upcoming: { classes: 2, gross: 1500, commission: 450, teacher: 1050 },
  },
  payouts: [{ id: "p1", amount: 250, status: "PAID", periodStart: "2026-03-01", periodEnd: "2026-03-31", transactionRef: null, createdAt: "2026-04-01T00:00:00Z" }],
  transactions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.urls.length = 0;
  mocks.resources["/api/teachers/earnings"] = resource(earnings);
  mocks.resources["/api/teachers/earnings/history"] = resource({
    period: { gross: 1000, commission: 300, earned: 700, paidOut: 0, classes: 1 },
    history: { rows: [], hasMore: false, nextCursor: null },
    upcomingClasses: [],
  });
  mocks.resources["/api/teachers/wallet"] = resource({ balance: 0, transactions: [], hasMore: false, nextCursor: null });
  mocks.resources["/api/invoices"] = resource({ invoices: [] });
});
afterEach(cleanup);

describe("earnings tab: amounts are coins (₹1 each), not paise", () => {
  it("shows a ₹700 earning as ₹700, never ₹7", () => {
    render(<EarningsPage />);
    expect(screen.getAllByText("₹700").length).toBeGreaterThan(0);
    expect(screen.queryByText("₹7")).toBeNull();
  });

  it("separates available, pending, upcoming and paid-out money", () => {
    render(<EarningsPage />);
    expect(within(cardLabel("Available to withdraw")!.parentElement!).getByText("₹350")).toBeTruthy();
    expect(cardLabel("Pending earnings")).toBeTruthy();
    expect(screen.getByText("Upcoming class earnings")).toBeTruthy();
    expect(screen.getByText("₹1,050")).toBeTruthy();
    expect(screen.getByText(/Expected from 2 paid classes/)).toBeTruthy();
    expect(cardLabel("Paid out")).toBeTruthy();
  });

  it("formats a payout of 250 coins as ₹250", () => {
    render(<EarningsPage />);
    expect(screen.getByText("₹250")).toBeTruthy();
  });

  it("asks for the earnings in the teacher's timezone", () => {
    render(<EarningsPage />);
    expect(mocks.urls.some((u) => /^\/api\/teachers\/earnings\?tz=-?\d+$/.test(u))).toBe(true);
    expect(mocks.urls.some((u) => u.startsWith("/api/teachers/earnings/history?"))).toBe(true);
  });

  it("still renders an older response that has no balances", () => {
    const { balances: _omit, ...legacy } = earnings;
    void _omit;
    mocks.resources["/api/teachers/earnings"] = resource(legacy);
    render(<EarningsPage />);
    expect(cardLabel("Available to withdraw")).toBeTruthy();
    expect(within(cardLabel("Available to withdraw")!.parentElement!).getByText("₹0")).toBeTruthy();
    // The pending card is hidden, but its filter option remains.
    expect(cardLabel("Pending earnings")).toBeUndefined();
  });
});
