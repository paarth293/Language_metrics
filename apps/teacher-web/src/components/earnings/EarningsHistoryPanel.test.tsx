// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";

const mocks = vi.hoisted(() => ({ calls: [] as Array<string | null>, report: undefined as unknown }));

vi.mock("@repo/ui/useResource", () => ({
  useJsonResource: (url: string | null) => {
    mocks.calls.push(url);
    return { data: url ? mocks.report : undefined, isLoading: false, isStale: false, updatedAt: null, refetch: vi.fn() };
  },
}));
vi.mock("@/lib/fetch-with-refresh", () => ({ fetchWithRefresh: vi.fn() }));

import { EarningsHistoryPanel } from "./EarningsHistoryPanel";

const row = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  kind: "CLASS_EARNING",
  studentName: "Asha Verma",
  classDate: "2026-03-09T09:00:00Z",
  bookingId: "11111111-aaaa-4aaa-8aaa-111111111111",
  transactionRef: "settle:22222222-bbbb-4bbb-8bbb-222222222222",
  paymentDate: "2026-03-09T10:00:00Z",
  gross: 1000,
  commissionPct: 30,
  commission: 300,
  teacher: 700,
  paymentStatus: "SETTLED",
  earningStatus: "AVAILABLE",
  refundStatus: "NONE",
  ...over,
});

const report = (rows: unknown[], extra: Record<string, unknown> = {}) => ({
  period: { gross: 1000, commission: 300, earned: 700, paidOut: 0, classes: 1 },
  history: { rows, hasMore: false, nextCursor: null },
  upcomingClasses: [],
  ...extra,
});

const lastUrl = () => mocks.calls.filter(Boolean).at(-1) as string;
const params = () => new URL(lastUrl(), "https://x.test").searchParams;

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.report = report([row()]);
});
afterEach(cleanup);

describe("EarningsHistoryPanel", () => {
  it("lists each class with the detail a teacher needs to check it", () => {
    render(<EarningsHistoryPanel />);
    const r = screen.getByTestId("history-row");
    expect(within(r).getByText("Asha Verma")).toBeTruthy();
    expect(within(r).getByText("₹1,000")).toBeTruthy(); // gross
    expect(within(r).getByText("₹300")).toBeTruthy(); // 30% commission
    expect(within(r).getByText("₹700")).toBeTruthy(); // teacher share
    expect(within(r).getByText(/Commission \(30%\)/)).toBeTruthy();
    expect(within(r).getByText("Available")).toBeTruthy();
    expect(within(r).getByText(/Booking 11111111-aaaa/)).toBeTruthy();
    expect(within(r).getByText(/Transaction settle:22222222/)).toBeTruthy();
    expect(within(r).getByText(/Payment Paid/)).toBeTruthy();
  });

  it("shows totals for the filtered rows", () => {
    render(<EarningsHistoryPanel />);
    const totals = screen.getByTestId("period-totals");
    expect(within(totals).getByText("₹1,000")).toBeTruthy();
    expect(within(totals).getByText("₹300")).toBeTruthy();
    expect(within(totals).getByText("₹700")).toBeTruthy();
  });

  it("asks the server for the chosen period and view, in the teacher's timezone", () => {
    render(<EarningsHistoryPanel />);
    expect(params().get("range")).toBe("all");
    expect(params().get("tz")).toMatch(/^-?\d+$/);

    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "prev_month" } });
    expect(params().get("range")).toBe("prev_month");

    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "pending" } });
    expect(params().get("view")).toBe("pending");
    expect(params().get("range")).toBe("prev_month");
  });

  it("offers every filter the teacher asked for", () => {
    render(<EarningsHistoryPanel />);
    const labels = (name: string) => within(screen.getByLabelText(name)).getAllByRole("option").map((o) => o.textContent);
    expect(labels("Period")).toEqual(["All time", "Today", "This week", "This month", "Previous month", "Custom range"]);
    expect(labels("Show")).toEqual(["Everything", "Completed classes", "Upcoming classes", "Pending earnings", "Available to withdraw", "Paid out"]);
  });

  it("a custom range waits for both dates, then sends an inclusive local-day range", () => {
    render(<EarningsHistoryPanel />);
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "custom" } });
    expect(screen.getByText("Choose a start and end date.")).toBeTruthy();
    expect(mocks.calls.at(-1)).toBeNull();

    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-03-01" } });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-03-31" } });
    const p = params();
    expect(p.get("range")).toBe("custom");
    expect(new Date(p.get("from")!).getTime()).toBe(new Date(2026, 2, 1).getTime());
    // The last day is included: the range ends at the start of April.
    expect(new Date(p.get("to")!).getTime()).toBe(new Date(2026, 3, 1).getTime());
  });

  it("marks refunds and reversed rows", () => {
    mocks.report = report([row({ refundStatus: "PARTIAL" }), row({ id: "e2", kind: "REVERSAL", earningStatus: "REVERSED", refundStatus: "NONE", teacher: -350, gross: -500, commission: -150 })]);
    render(<EarningsHistoryPanel />);
    expect(screen.getByText("Partly refunded")).toBeTruthy();
    expect(screen.getByText("Reversed")).toBeTruthy();
  });

  it("the upcoming view lists paid classes as expected earnings, with the 30/70 split", () => {
    mocks.report = report([], {
      period: { gross: 1000, commission: 300, earned: 700, paidOut: 0, classes: 1 },
      upcomingClasses: [{ classSessionId: "s1", bookingId: "b1", studentName: "Ravi", scheduledStart: "2026-03-20T10:00:00Z", status: "SCHEDULED", gross: 1000, commissionPct: 30, commission: 300, teacher: 700 }],
    });
    render(<EarningsHistoryPanel />);
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "upcoming" } });
    expect(screen.getByText("Expected")).toBeTruthy();
    expect(screen.getByText(/not available to withdraw until the class is taught/)).toBeTruthy();
    expect(screen.getByText("You will earn")).toBeTruthy();
  });

  it("says so when nothing matches", () => {
    mocks.report = report([], { period: { gross: 0, commission: 0, earned: 0, paidOut: 0, classes: 0 } });
    render(<EarningsHistoryPanel />);
    expect(screen.getByText("No earnings match these filters.")).toBeTruthy();
  });
});
