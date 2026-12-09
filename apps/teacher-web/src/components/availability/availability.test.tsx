// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { addDays, dateKeyInZone, longDate } from "@repo/ui/booking/slot-format";
import { __resetCacheForTests } from "@repo/ui/resource-cache";
import { WeeklyHours } from "./WeeklyHours";
import { CalendarPanel } from "./CalendarPanel";
import { Preferences } from "./Preferences";

/**
 * The teacher's availability screens, against mocked HTTP.
 *
 * What matters here is the contract with the server: what is sent, and the
 * rule that a change which would strand booked classes is NEVER applied until
 * the teacher has read the list and confirmed, at which point the same request
 * is repeated with acknowledgeConflicts.
 */
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/fetch-with-refresh", () => ({ fetchWithRefresh: fetchMock }));

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const CONFLICT = {
  code: "SCHEDULE_CONFLICT",
  error: "1 booked class falls outside this schedule.",
  conflicts: [
    { sessionId: "s1", bookingId: "b1", startAt: "2026-12-16T09:00:00.000Z", endAt: "2026-12-16T10:00:00.000Z", studentName: "Aiko Tanaka", status: "SCHEDULED" },
  ],
};

const bodyOf = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body));

beforeEach(() => {
  fetchMock.mockReset();
  __resetCacheForTests();
});
afterEach(cleanup);

describe("WeeklyHours", () => {
  const weekly = [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }];

  it("lets a day hold several ranges and saves exactly what was entered", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { weekly: [], timeZone: "Asia/Kolkata" }));
    const onSaved = vi.fn();
    render(<WeeklyHours weekly={weekly} timeZone="Asia/Kolkata" timeZoneSaved onSaved={onSaved} />);

    const save = screen.getByRole("button", { name: "Save weekly hours" });
    expect(save).toBeDisabled(); // nothing changed yet

    fireEvent.click(screen.getAllByRole("button", { name: "Add another time range" })[0]!);
    const starts = screen.getAllByLabelText("Monday start");
    const ends = screen.getAllByLabelText("Monday end");
    expect(starts).toHaveLength(2);
    fireEvent.change(starts[1]!, { target: { value: "15:00" } });
    fireEvent.change(ends[1]!, { target: { value: "18:00" } });

    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("Weekly hours saved"));
    expect(fetchMock).toHaveBeenCalledWith("/api/teachers/availability", expect.objectContaining({ method: "PUT" }));
    expect(bodyOf(fetchMock.mock.calls[0]!)).toEqual({
      availability: [
        { dayOfWeek: 1, startTime: "09:00", endTime: "12:00" },
        { dayOfWeek: 1, startTime: "15:00", endTime: "18:00" },
      ],
      timeZone: "Asia/Kolkata",
      acknowledgeConflicts: false,
    });
  });

  it("refuses to save overlapping ranges and says why", () => {
    render(<WeeklyHours weekly={weekly} timeZone="UTC" timeZoneSaved onSaved={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Add another time range" })[0]!);
    fireEvent.change(screen.getAllByLabelText("Monday start")[1]!, { target: { value: "11:00" } });
    fireEvent.change(screen.getAllByLabelText("Monday end")[1]!, { target: { value: "13:00" } });
    expect(screen.getByRole("alert")).toHaveTextContent("overlap");
    expect(screen.getByRole("button", { name: "Save weekly hours" })).toBeDisabled();
  });

  it("turning a day off removes its ranges", async () => {
    fetchMock.mockResolvedValueOnce(json(200, {}));
    render(<WeeklyHours weekly={weekly} timeZone="UTC" timeZoneSaved onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("switch", { name: "Monday available" }));
    expect(screen.getAllByText("Not available", { selector: "p" })).toHaveLength(7); // every day is now off
    fireEvent.click(screen.getByRole("button", { name: "Save weekly hours" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(bodyOf(fetchMock.mock.calls[0]!).availability).toEqual([]);
  });

  it("warns about booked classes first, and only saves after the teacher confirms", async () => {
    fetchMock.mockResolvedValueOnce(json(409, CONFLICT)).mockResolvedValueOnce(json(200, {}));
    const onSaved = vi.fn();
    render(<WeeklyHours weekly={weekly} timeZone="UTC" timeZoneSaved onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("switch", { name: "Monday available" }));
    fireEvent.click(screen.getByRole("button", { name: "Save weekly hours" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Aiko Tanaka")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("not");
    expect(onSaved).not.toHaveBeenCalled();
    expect(bodyOf(fetchMock.mock.calls[0]!).acknowledgeConflicts).toBe(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep the classes and save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(bodyOf(fetchMock.mock.calls[1]!).acknowledgeConflicts).toBe(true);
  });

  it("going back from the warning saves nothing", async () => {
    fetchMock.mockResolvedValueOnce(json(409, CONFLICT));
    const onSaved = vi.fn();
    render(<WeeklyHours weekly={weekly} timeZone="UTC" timeZoneSaved onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("switch", { name: "Monday available" }));
    fireEvent.click(screen.getByRole("button", { name: "Save weekly hours" }));
    fireEvent.click(await screen.findByRole("button", { name: "Go back without saving" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("shows the server's message when a save is rejected", async () => {
    fetchMock.mockResolvedValueOnce(json(400, { errors: ["Monday: ranges overlap."] }));
    render(<WeeklyHours weekly={weekly} timeZone="UTC" timeZoneSaved onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("switch", { name: "Tuesday available" }));
    fireEvent.click(screen.getByRole("button", { name: "Save weekly hours" }));
    expect(await screen.findByText("Monday: ranges overlap.")).toBeInTheDocument();
  });
});

describe("Preferences", () => {
  const prefs = { classMinutes: 60, slotIntervalMinutes: 60, bufferMinutes: 0, minNoticeMinutes: 120, maxAdvanceDays: 60, maxBookingsPerDay: null };

  it("sends the chosen values, and clears the daily cap back to null", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { preferences: prefs }));
    const onSaved = vi.fn();
    render(<Preferences initial={{ ...prefs, maxBookingsPerDay: 4 }} onSaved={onSaved} />);
    expect(screen.getByRole("button", { name: "Save preferences" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Break between classes"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Most classes a day"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(bodyOf(fetchMock.mock.calls[0]!)).toEqual({ ...prefs, bufferMinutes: 15, maxBookingsPerDay: null });
  });
});

describe("CalendarPanel", () => {
  const tz = "UTC";
  const today = dateKeyInZone(new Date(), tz);
  const tomorrow = addDays(today, 1);
  const everyDay = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: "09:00", endTime: "12:00" }));
  // (?!\d): "Tuesday, December 1" must not also match "Tuesday, December 15" (en-US word order).
  const cellFor = (key: string) => screen.getByRole("gridcell", { name: new RegExp(`^${longDate(key)}(?!\\d)`) });

  const monthResponse = (extra: Record<string, unknown> = {}) => ({ sessions: [], holds: [], ...extra });
  const mockMonth = (payload: unknown) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(200, payload)));
  };
  afterEach(() => vi.unstubAllGlobals());

  it("shows open, booked, pending and blocked days from real data", async () => {
    const start = `${addDays(today, 2)}T09:00:00.000Z`;
    mockMonth(
      monthResponse({
        sessions: [
          { id: "s1", status: "SCHEDULED", scheduledStart: start, scheduledEnd: `${addDays(today, 2)}T10:00:00.000Z`, booking: { id: "b1", status: "CONFIRMED", type: "HOURLY" }, student: { userId: "u1", name: "Aiko Tanaka" } },
        ],
        holds: [{ id: "h1", startAt: `${addDays(today, 3)}T10:00:00.000Z`, endAt: `${addDays(today, 3)}T11:00:00.000Z` }],
      })
    );
    render(
      <CalendarPanel
        weekly={everyDay}
        exceptions={[{ id: "e1", date: tomorrow, kind: "BLOCK", startMinute: null, endMinute: null, reason: "HOLIDAY", note: null }]}
        timeZone={tz}
        onChanged={vi.fn()}
      />
    );
    await waitFor(() => expect(cellFor(addDays(today, 2))).toHaveAccessibleName(/1 booked/));
    expect(cellFor(tomorrow)).toHaveAccessibleName(/blocked/);
    expect(cellFor(addDays(today, 3))).toHaveAccessibleName(/1 pending/);
    // A day that is merely open.
    expect(cellFor(addDays(today, 4))).toHaveAccessibleName(/open/);
  });

  it("blocks a whole day without sending times, then reports the save", async () => {
    mockMonth(monthResponse());
    fetchMock.mockResolvedValueOnce(json(201, { exception: { id: "e9" } }));
    const onChanged = vi.fn();
    render(<CalendarPanel weekly={everyDay} exceptions={[]} timeZone={tz} onChanged={onChanged} />);

    fireEvent.click(cellFor(tomorrow));
    fireEvent.click(screen.getByRole("button", { name: /Change this date/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Date change saved"));
    expect(bodyOf(fetchMock.mock.calls[0]!)).toMatchObject({ date: tomorrow, kind: "BLOCK", reason: "HOLIDAY", acknowledgeConflicts: false });
    expect(bodyOf(fetchMock.mock.calls[0]!)).not.toHaveProperty("startTime");
  });

  it("extra hours send their window; an end before the start can't be submitted", async () => {
    mockMonth(monthResponse());
    fetchMock.mockResolvedValueOnce(json(201, { exception: { id: "e9" } }));
    render(<CalendarPanel weekly={everyDay} exceptions={[]} timeZone={tz} onChanged={vi.fn()} />);

    fireEvent.click(cellFor(tomorrow));
    fireEvent.click(screen.getByRole("button", { name: /Change this date/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Add extra hours/ }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("Until"), { target: { value: "17:00" } });
    expect(screen.getByRole("button", { name: "Save change" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Until"), { target: { value: "20:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(bodyOf(fetchMock.mock.calls[0]!)).toMatchObject({ kind: "EXTRA", startTime: "18:00", endTime: "20:00" });
  });

  it("a block over a booked class asks first and keeps the class when confirmed", async () => {
    mockMonth(monthResponse());
    fetchMock.mockResolvedValueOnce(json(409, CONFLICT)).mockResolvedValueOnce(json(201, { exception: { id: "e9" } }));
    const onChanged = vi.fn();
    render(<CalendarPanel weekly={everyDay} exceptions={[]} timeZone={tz} onChanged={onChanged} />);

    fireEvent.click(cellFor(tomorrow));
    fireEvent.click(screen.getByRole("button", { name: /Change this date/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Aiko Tanaka")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep the classes and save" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(bodyOf(fetchMock.mock.calls[1]!).acknowledgeConflicts).toBe(true);
  });

  it("removes a date change with a DELETE for that exception", async () => {
    mockMonth(monthResponse());
    fetchMock.mockResolvedValueOnce(json(200, { removed: true }));
    const onChanged = vi.fn();
    render(
      <CalendarPanel
        weekly={everyDay}
        exceptions={[{ id: "11111111-1111-4111-8111-111111111111", date: tomorrow, kind: "BLOCK", startMinute: null, endMinute: null, reason: "LEAVE", note: null }]}
        timeZone={tz}
        onChanged={onChanged}
      />
    );
    fireEvent.click(cellFor(tomorrow));
    fireEvent.click(screen.getByRole("button", { name: /Remove: Whole day blocked/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Date change removed"));
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/teachers/availability/exceptions/11111111-1111-4111-8111-111111111111");
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe("DELETE");
  });

  it("past days are read-only", async () => {
    mockMonth(monthResponse());
    render(<CalendarPanel weekly={everyDay} exceptions={[]} timeZone={tz} onChanged={vi.fn()} />);
    // Yesterday may sit in the previous month on the 1st; step back if so.
    const yesterday = addDays(today, -1);
    if (yesterday.slice(0, 7) !== today.slice(0, 7)) fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    fireEvent.click(cellFor(yesterday));
    expect(screen.queryByRole("button", { name: /Change this date/ })).toBeNull();
    expect(screen.getByText(/can.t be changed/)).toBeInTheDocument();
  });
});
