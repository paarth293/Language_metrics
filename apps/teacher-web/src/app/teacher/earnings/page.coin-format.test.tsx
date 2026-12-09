// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";

const mocks = vi.hoisted(() => ({ resources: {} as Record<string, unknown> }));

vi.mock("@repo/ui/useResource", () => ({
  useJsonResource: (url: string) => mocks.resources[url.split("?")[0]!],
}));
vi.mock("@repo/ui/useStickyState", () => ({
  useStickyState: () => ["wallet", vi.fn()],
}));
vi.mock("@repo/ui/StaleDataNotice", () => ({ StaleDataNotice: () => null }));
vi.mock("@/lib/fetch-with-refresh", () => ({ fetchWithRefresh: vi.fn() }));

import EarningsPage from "./page";

const resource = (data: unknown) => ({
  data,
  isLoading: false,
  isStale: false,
  updatedAt: null,
  refetch: vi.fn(),
});

const tx = (id: string, amount: number) => ({
  id,
  type: "EARNING",
  amount,
  description: `Entry ${id}`,
  createdAt: "2026-12-07T10:00:00.000Z",
});

function setWallet(balance: unknown, transactions: unknown[]) {
  mocks.resources["/api/teachers/earnings"] = resource({
    summary: {
      totalEarnings: 4_50_000,
      totalCommission: 0,
      totalStudentPayments: 0,
      totalClasses: 3,
      thisMonth: { earnings: 0, classes: 0 },
      thisWeek: { earnings: 0, classes: 0 },
      today: { earnings: 0, classes: 0 },
    },
    payouts: [],
    transactions: [],
  });
  mocks.resources["/api/teachers/wallet"] = resource({ balance, transactions, hasMore: false, nextCursor: null });
  mocks.resources["/api/invoices"] = resource({ invoices: [] });
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("earnings page: coin and money formatting", () => {
  it("shows the balance as 500, never 0500, and groups large balances", () => {
    setWallet("0500", []);
    render(<EarningsPage />);
    expect(screen.getByText("500")).toBeTruthy();
    expect(screen.queryByText("0500")).toBeNull();
    cleanup();

    setWallet(12500, []);
    render(<EarningsPage />);
    expect(screen.getByText("12,500")).toBeTruthy();
  });

  it("shows a zero balance as 0 rather than blank", () => {
    setWallet(0, []);
    render(<EarningsPage />);
    expect(screen.getByText("0")).toBeTruthy();
  });

  it("signs transactions: + for credits, a real minus for debits, nothing for zero", () => {
    setWallet(100, [tx("a", 25), tx("b", -25), tx("c", 0), tx("d", -1500)]);
    render(<EarningsPage />);
    expect(screen.getByText("+25")).toBeTruthy();
    expect(screen.getByText("−25")).toBeTruthy();
    expect(screen.getByText("−1,500")).toBeTruthy();
    // 0 appears for the zero-amount row only as a bare "0".
    expect(screen.getAllByText("0").length).toBeGreaterThan(0);
  });
});
