import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { booking: { findFirst } } }));

import { clearBookingAccessCache, hasBooking } from "./chat-access";

/** A UUID per number: hasBooking refuses ids that are not UUIDs before it queries. */
const uid = (n: number | string) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const S0 = uid(100), S1 = uid(101), S2 = uid(102), T = uid(200), T1 = uid(201), T2 = uid(202), ONE_MORE = uid(300);

beforeEach(() => {
  findFirst.mockReset();
  vi.useFakeTimers();
  clearBookingAccessCache();
});
afterEach(() => vi.useRealTimers());

describe("hasBooking", () => {
  it("asks the database once for a pair and remembers a yes, so polling does not repeat the query", async () => {
    findFirst.mockResolvedValue({ id: "b1" });

    expect(await hasBooking(S1, T1)).toBe(true);
    expect(await hasBooking(S1, T1)).toBe(true);
    expect(await hasBooking(S1, T1)).toBe(true);

    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith({ where: { studentId: S1, teacherId: T1 }, select: { id: true } });
  });

  it("never remembers a no, so a booking made a moment later opens the conversation at once", async () => {
    findFirst.mockResolvedValueOnce(null);
    expect(await hasBooking(S1, T1)).toBe(false);

    findFirst.mockResolvedValueOnce({ id: "b1" });
    expect(await hasBooking(S1, T1)).toBe(true);

    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it("keeps pairs separate, and does not let one pair vouch for another", async () => {
    findFirst.mockResolvedValueOnce({ id: "b1" }).mockResolvedValueOnce(null);

    expect(await hasBooking(S1, T1)).toBe(true);
    expect(await hasBooking(S1, T2)).toBe(false);
    expect(await hasBooking(S2, T1)).toBe(false);
  });

  it("checks again once the remembered yes has expired", async () => {
    findFirst.mockResolvedValue({ id: "b1" });

    await hasBooking(S1, T1);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await hasBooking(S1, T1);

    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it("stays bounded: the oldest pair is dropped when the table is full", async () => {
    findFirst.mockResolvedValue({ id: "b" });

    for (let i = 0; i < 5_000; i++) await hasBooking(uid(1000 + i), T);
    expect(findFirst).toHaveBeenCalledTimes(5_000);

    await hasBooking(ONE_MORE, T); // evicts the first pair
    expect(findFirst).toHaveBeenCalledTimes(5_001);

    await hasBooking(uid(1001), T); // still remembered
    expect(findFirst).toHaveBeenCalledTimes(5_001);
    await hasBooking(uid(1000), T); // evicted, asks again
    expect(findFirst).toHaveBeenCalledTimes(5_002);
  });

  it.each([
    ["a student id", "abc", T1],
    ["a teacher id", S1, "abc"],
    ["both ids", "../etc", "1"],
    ["an empty teacher id", S1, ""],
  ])("answers no for %s that is not a UUID without querying, since Prisma would throw on it", async (_label, student, teacher) => {
    expect(await hasBooking(student, teacher)).toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });
});
