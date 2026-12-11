import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BookingFlow, type ClassOption } from "./BookingFlow";
import { dateKeyInZone, formatTimeRange, longDate } from "./slot-format";

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const NOW = new Date("2026-12-09T10:00:00Z");
const TODAY = dateKeyInZone(NOW, ZONE);
const OPEN_DAY = "2026-12-14"; // a Monday later in the same month

const OPTIONS: ClassOption[] = [
  { id: "demo", title: "Demo class", subtitle: "45 min · one per teacher", coins: 29 },
  { id: "00000000-0000-4000-8000-0000000000a1", title: "Hourly class", subtitle: "Per hour", coins: 500, secondary: "≈ ₹500" },
];

const slot = (h: number, m = 0, mins = 45) => {
  const start = new Date(Date.UTC(2026, 11, 14, h, m));
  return { startAt: start.toISOString(), endAt: new Date(start.getTime() + mins * 60_000).toISOString() };
};

type Handler = (url: URL, init?: RequestInit) => { status?: number; body: unknown };

function mockFetch(handler: Handler) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    calls.push({ url, init });
    const { status = 200, body } = handler(url, init);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const datesBody = (over: object = {}) => ({
  teacherTimeZone: "Asia/Kolkata", studentTimeZone: ZONE, durationMinutes: 45, coins: 29, bookingType: "DEMO",
  dates: [{ date: OPEN_DAY, slots: 3 }], ...over,
});
const slotsBody = (slots = [slot(4), slot(5), slot(6)], over: object = {}) => ({
  teacherTimeZone: "Asia/Kolkata", studentTimeZone: ZONE, date: OPEN_DAY, durationMinutes: 45, coins: 29, bookingType: "DEMO", slots, ...over,
});

function renderFlow(fetchImpl: typeof fetch, props: Partial<React.ComponentProps<typeof BookingFlow>> = {}) {
  return render(
    <BookingFlow
      teacherId="22222222-2222-4222-8222-222222222222"
      teacherName="Ray Gupta"
      options={OPTIONS}
      initialOptionId="demo"
      balance={447}
      fetchImpl={fetchImpl}
      walletHref="/wallet"
      classesHref="/classes"
      dashboardHref="/dashboard"
      {...props}
    />
  );
}

/** The calendar cell for a date key, found by its accessible label. */
const enabled = (el: HTMLElement) => !(el as HTMLButtonElement).disabled;
// The (?!\d) stops "Tuesday, December 1" from also matching "Tuesday, December 15" in
// locales that write the month before the day.
const dayButton = (key: string) => screen.getByRole("button", { name: new RegExp(`^${longDate(key)}(?!\\d)`) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("BookingFlow", () => {
  it("shows no free-form date or time input — only the teacher's dates", async () => {
    const { fn } = mockFetch((url) => ({ body: url.pathname.endsWith("/dates") ? datesBody() : slotsBody() }));
    const { container } = renderFlow(fn);
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    expect(container.querySelector('input[type="datetime-local"], input[type="date"], input[type="time"]')).toBeNull();
  });

  it("loads availability once when the page passes no fetch of its own", async () => {
    const { fn, calls } = mockFetch(() => ({ body: datesBody() }));
    vi.stubGlobal("fetch", fn);
    renderFlow(fn, { fetchImpl: undefined });
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("asks the server for dates in the student's zone for the chosen class type", async () => {
    const { fn, calls } = mockFetch(() => ({ body: datesBody() }));
    renderFlow(fn);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const u = calls[0]!.url;
    expect(u.pathname).toBe("/api/students/teacher/22222222-2222-4222-8222-222222222222/availability/dates");
    expect(u.searchParams.get("tz")).toBe(ZONE);
    expect(u.searchParams.get("classType")).toBe("demo");
  });

  it("enables only dates with slots, and disables past and empty dates", async () => {
    const { fn } = mockFetch(() => ({ body: datesBody() }));
    renderFlow(fn);
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    expect(enabled(dayButton("2026-12-15"))).toBe(false); // no availability
    expect(enabled(dayButton("2026-12-01"))).toBe(false); // past
    expect(enabled(dayButton(TODAY))).toBe(false); // today has none either
    expect(screen.getByText(/December 2026/)).toBeTruthy();
  });

  it("shows the selected date's slots as cards and highlights the chosen one", async () => {
    const { fn } = mockFetch((url) => ({ body: url.pathname.endsWith("/dates") ? datesBody() : slotsBody() }));
    renderFlow(fn);
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    fireEvent.click(dayButton(OPEN_DAY));

    const group = await screen.findByRole("radiogroup", { name: /Available slots on/ });
    const cards = within(group).getAllByRole("radio");
    expect(cards).toHaveLength(3);
    expect(cards[0]!.textContent).toContain(formatTimeRange(slot(4).startAt, slot(4).endAt, ZONE));
    fireEvent.click(cards[1]!);
    expect(cards[1]!.getAttribute("aria-checked")).toBe("true");
    expect(cards[0]!.getAttribute("aria-checked")).toBe("false");
  });

  it("says so when a date has no slots", async () => {
    const { fn } = mockFetch((url) => ({ body: url.pathname.endsWith("/dates") ? datesBody() : slotsBody([]) }));
    renderFlow(fn);
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    fireEvent.click(dayButton(OPEN_DAY));
    expect(await screen.findByText("No available slots for this date. Please select another date.")).toBeTruthy();
  });

  it("changing class type refetches the dates and clears the date and slot", async () => {
    const { fn, calls } = mockFetch((url) => ({ body: url.pathname.endsWith("/dates") ? datesBody() : slotsBody() }));
    renderFlow(fn);
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    fireEvent.click(dayButton(OPEN_DAY));
    fireEvent.click((await screen.findAllByRole("radio", { name: /–/ }))[0]!);
    expect(screen.getByLabelText("Booking summary")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /Hourly class/ }));
    await waitFor(() => expect(calls.some((c) => c.url.searchParams.get("classType") === OPTIONS[1]!.id)).toBe(true));
    expect(screen.queryByLabelText("Booking summary")).toBeNull();
    expect(screen.getByText(/Choose a date first/)).toBeTruthy();
  });

  it("summarises the booking, reserves with an idempotency key, then pays", async () => {
    const reservation = {
      id: "r-1", status: "HELD", startAt: slot(4).startAt, endAt: slot(4).endAt, durationMinutes: 45, coins: 29,
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(), teacherName: "Ray Gupta",
    };
    const { fn, calls } = mockFetch((url) => {
      if (url.pathname.endsWith("/dates")) return { body: datesBody() };
      if (url.pathname.endsWith("/slots")) return { body: slotsBody() };
      if (url.pathname.endsWith("/reservations")) return { status: 201, body: { reservation } };
      if (url.pathname.endsWith("/confirm")) return { status: 201, body: { booking: { id: "b-1" }, reservation: { ...reservation, status: "CONFIRMED" } } };
      return { status: 404, body: {} };
    });
    const onBooked = vi.fn();
    renderFlow(fn, { onBooked });

    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    fireEvent.click(dayButton(OPEN_DAY));
    fireEvent.click((await screen.findAllByRole("radio", { name: /–/ }))[0]!);

    const summary = screen.getByLabelText("Booking summary");
    expect(within(summary).getByText("Ray Gupta")).toBeTruthy();
    expect(within(summary).getByText("Demo class")).toBeTruthy();
    expect(within(summary).getByText(longDate(OPEN_DAY))).toBeTruthy();
    expect(within(summary).getByText("45 minutes")).toBeTruthy();
    expect(within(summary).getByText("29 coins")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(await screen.findByRole("heading", { name: "Confirm and pay" })).toBeTruthy();
    expect(screen.getByRole("timer")).toBeTruthy();

    const reserveCall = calls.find((c) => c.url.pathname.endsWith("/reservations"))!;
    expect(reserveCall.init?.method).toBe("POST");
    expect((reserveCall.init?.headers as Record<string, string>)["Idempotency-Key"]).toMatch(/^bk-/);
    expect(JSON.parse(String(reserveCall.init?.body))).toEqual({ classType: "demo", slotStart: slot(4).startAt, timeZone: ZONE });

    fireEvent.click(screen.getByRole("button", { name: /Pay 29 coins/ }));
    expect(await screen.findByRole("heading", { name: "Class booked" })).toBeTruthy();
    expect(onBooked).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "View my classes" }).getAttribute("href")).toBe("/classes");
  });

  it("tells the student when the slot was taken, and refreshes the list", async () => {
    let slotCalls = 0;
    const { fn } = mockFetch((url) => {
      if (url.pathname.endsWith("/dates")) return { body: datesBody() };
      if (url.pathname.endsWith("/slots")) {
        slotCalls++;
        return { body: slotsBody(slotCalls === 1 ? [slot(4), slot(5)] : [slot(5)]) };
      }
      return { status: 409, body: { code: "SLOT_TAKEN", error: "This slot is no longer available. Please select another time." } };
    });
    renderFlow(fn);
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    fireEvent.click(dayButton(OPEN_DAY));
    fireEvent.click((await screen.findAllByRole("radio", { name: /–/ }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));

    expect((await screen.findAllByText("This slot is no longer available. Please select another time.")).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByRole("radio", { name: /–/ })).toHaveLength(1));
    expect(screen.queryByLabelText("Booking summary")).toBeNull();
  });

  it("with too few coins, keeps the hold, offers a top-up and does not allow paying", async () => {
    const reservation = {
      id: "r-2", status: "HELD", startAt: slot(4).startAt, endAt: slot(4).endAt, durationMinutes: 45, coins: 500,
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(), teacherName: "Ray Gupta",
    };
    const { fn } = mockFetch((url) => {
      if (url.pathname.endsWith("/dates")) return { body: datesBody() };
      if (url.pathname.endsWith("/slots")) return { body: slotsBody() };
      return { status: 201, body: { reservation } };
    });
    renderFlow(fn, { balance: 100 });
    await waitFor(() => expect(enabled(dayButton(OPEN_DAY))).toBe(true));
    fireEvent.click(dayButton(OPEN_DAY));
    fireEvent.click((await screen.findAllByRole("radio", { name: /–/ }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));

    await screen.findByRole("heading", { name: "Confirm and pay" });
    expect(screen.getByText(/You need 400 more coins/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "top up your wallet" }).getAttribute("href")).toBe("/wallet");
    expect(enabled(screen.getByRole("button", { name: /Pay 500 coins/ }))).toBe(false);
  });

  it("naming the time zone the times are shown in", async () => {
    const { fn } = mockFetch(() => ({ body: datesBody() }));
    renderFlow(fn);
    expect(await screen.findByText(/Times shown in/)).toBeTruthy();
  });
});
