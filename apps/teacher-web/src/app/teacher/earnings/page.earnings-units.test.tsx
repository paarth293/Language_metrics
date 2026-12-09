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
    expect(within(cardLabel("Available for payout")!.parentElement!).getByText("₹350")).toBeTruthy();
    expect(screen.getAllByText("Pending earnings").length).toBeGreaterThan(0);
    expect(screen.getByText("Upcoming class earnings")).toBeTruthy();
    expect(screen.getByText("₹1,050")).toBeTruthy();
    expect(screen.getByText(/Expected from 2 paid classes/)).toBeTruthy();
    expect(screen.getAllByText("Paid out").length).toBeGreaterThan(0);
  });

  it("formats a payout of 250 coins as ₹250", () => {
    render(<EarningsPage />);
    expect(screen.getByText("₹250")).toBeTruthy();
  });

  it("shows the five money cards: lifetime, available, received, pending payout, commission", () => {
    mocks.resources["/api/teachers/earnings"] = resource({ ...earnings, payoutTotals: { received: 250, pending: 100 } });
    render(<EarningsPage />);
    expect(cardLabel("Lifetime earnings") ?? screen.getByText(/Lifetime earnings/)).toBeTruthy();
    expect(within(cardLabel("Available for payout")!.parentElement!).getByText("₹350")).toBeTruthy();
    const received = screen.getByText(/Total amount received/).parentElement!;
    expect(within(received).getByText("₹250")).toBeTruthy();
    const pending = screen.getByText(/Pending payout/).parentElement!;
    expect(within(pending).getByText("₹100")).toBeTruthy();
    const commission = screen.getByText(/Total platform commission/).parentElement!;
    expect(within(commission).getByText("₹300")).toBeTruthy();
  });

  it("lists a paid payout with its masked destination, UTR and a receipt button, and no receipt for a pending one", () => {
    mocks.resources["/api/teachers/earnings"] = resource({
      ...earnings,
      payouts: [
        { id: "p1", reference: "LMP-2026-000001", amount: 250, status: "PAID", method: "Bank transfer", destination: "HDFC Bank XXXXXXXX6789", utr: "UTR123456", paidAt: "2026-12-09T10:00:00Z", receiptAvailable: true, createdAt: "2026-12-09T09:00:00Z" },
        { id: "p2", reference: "LMP-2026-000002", amount: 100, status: "PENDING", method: "UPI", destination: "as****@okhdfc", utr: null, paidAt: null, receiptAvailable: false, createdAt: "2026-12-09T09:30:00Z" },
      ],
    });
    render(<EarningsPage />);
    expect(screen.getByText(/XXXXXXXX6789/)).toBeTruthy();
    expect(screen.getByText("UTR123456")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Download receipt/ })).toHaveLength(1);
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
    expect(cardLabel("Available for payout")).toBeTruthy();
    expect(within(cardLabel("Available for payout")!.parentElement!).getByText("₹0")).toBeTruthy();
    // The pending card is hidden, but its filter option remains.
    expect(cardLabel("Pending earnings")).toBeUndefined();
  });
});
