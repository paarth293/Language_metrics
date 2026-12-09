// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const mocks = vi.hoisted(() => ({ fetchWithRefresh: vi.fn(), resources: {} as Record<string, unknown> }));

vi.mock("@repo/ui/useResource", () => ({
  useJsonResource: (url: string) => mocks.resources[url.split("?")[0]!],
}));
vi.mock("@repo/ui/useStickyState", () => ({
  useStickyState: () => ["wallet", vi.fn()],
}));
vi.mock("@repo/ui/StaleDataNotice", () => ({ StaleDataNotice: () => null }));
vi.mock("@/lib/fetch-with-refresh", () => ({ fetchWithRefresh: mocks.fetchWithRefresh }));

import EarningsPage from "./page";

const tx = (n: number) => ({
  id: `tx-${n}`,
  type: "EARNING",
  amount: n,
  description: `Transaction ${n}`,
  createdAt: "2026-12-07T10:00:00.000Z",
});

const resource = (data: unknown) => ({
  data,
  isLoading: false,
  isStale: false,
  updatedAt: null,
  refetch: vi.fn(),
});

function setWallet(wallet: unknown) {
  mocks.resources["/api/teachers/earnings"] = resource({
    summary: {
      totalEarnings: 0,
      totalCommission: 0,
      totalStudentPayments: 0,
      totalClasses: 0,
      thisMonth: { earnings: 0, classes: 0 },
      thisWeek: { earnings: 0, classes: 0 },
      today: { earnings: 0, classes: 0 },
    },
    payouts: [],
    transactions: [],
  });
  mocks.resources["/api/teachers/wallet"] = resource(wallet);
  mocks.resources["/api/invoices"] = resource({ invoices: [] });
}

const olderResponse = (body: unknown, ok = true) =>
  ({ ok, status: ok ? 200 : 500, json: async () => body }) as unknown as Response;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("earnings page: coin wallet paging", () => {
  it("offers older transactions only when the wallet reports more, and appends them without duplicates", async () => {
    setWallet({
      balance: 100,
      transactions: [tx(1), tx(2)],
      hasMore: true,
      nextCursor: { before: "2026-12-07T10:00:00.000Z", beforeId: "tx-2" },
    });
    // The older page repeats tx-2, as a boundary shift could: it must show once.
    mocks.fetchWithRefresh.mockResolvedValue(
      olderResponse({ balance: 100, transactions: [tx(2), tx(3)], hasMore: false, nextCursor: null })
    );

    render(<EarningsPage />);
    expect(screen.getAllByText(/^Transaction \d$/)).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Show older transactions" }));

    await waitFor(() => expect(screen.getAllByText(/^Transaction \d$/)).toHaveLength(3));
    const url = new URL(String(mocks.fetchWithRefresh.mock.calls[0][0]), "https://x.test");
    expect(url.pathname).toBe("/api/teachers/wallet");
    expect(url.searchParams.get("before")).toBe("2026-12-07T10:00:00.000Z");
    expect(url.searchParams.get("beforeId")).toBe("tx-2");
    // Nothing older is left, so the control goes away.
    expect(screen.queryByRole("button", { name: "Show older transactions" })).toBeNull();
  });

  it("shows no control when the whole ledger fit on the first page", () => {
    setWallet({ balance: 100, transactions: [tx(1)], hasMore: false, nextCursor: null });

    render(<EarningsPage />);

    expect(screen.queryByRole("button", { name: "Show older transactions" })).toBeNull();
  });

  it("keeps what is already shown and says so when the older page fails to load", async () => {
    setWallet({
      balance: 100,
      transactions: [tx(1)],
      hasMore: true,
      nextCursor: { before: "2026-12-07T10:00:00.000Z", beforeId: "tx-1" },
    });
    mocks.fetchWithRefresh.mockResolvedValue(olderResponse({}, false));

    render(<EarningsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Show older transactions" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Could not load older transactions. Please try again.");
    expect(screen.getAllByText(/^Transaction \d$/)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Show older transactions" })).toBeTruthy();
  });
});
