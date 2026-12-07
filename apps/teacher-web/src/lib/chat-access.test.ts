import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { booking: { findFirst } } }));

import { clearBookingAccessCache, hasBooking } from "./chat-access";

beforeEach(() => {
  findFirst.mockReset();
  vi.useFakeTimers();
  clearBookingAccessCache();
});
afterEach(() => vi.useRealTimers());

describe("hasBooking", () => {
  it("asks the database once for a pair and remembers a yes, so polling does not repeat the query", async () => {
    findFirst.mockResolvedValue({ id: "b1" });

    expect(await hasBooking("s1", "t1")).toBe(true);
    expect(await hasBooking("s1", "t1")).toBe(true);
    expect(await hasBooking("s1", "t1")).toBe(true);

    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith({ where: { studentId: "s1", teacherId: "t1" }, select: { id: true } });
  });

  it("never remembers a no, so a booking made a moment later opens the conversation at once", async () => {
    findFirst.mockResolvedValueOnce(null);
    expect(await hasBooking("s1", "t1")).toBe(false);

    findFirst.mockResolvedValueOnce({ id: "b1" });
    expect(await hasBooking("s1", "t1")).toBe(true);

    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it("keeps pairs separate, and does not let one pair vouch for another", async () => {
    findFirst.mockResolvedValueOnce({ id: "b1" }).mockResolvedValueOnce(null);

    expect(await hasBooking("s1", "t1")).toBe(true);
    expect(await hasBooking("s1", "t2")).toBe(false);
    expect(await hasBooking("s2", "t1")).toBe(false);
  });

  it("checks again once the remembered yes has expired", async () => {
    findFirst.mockResolvedValue({ id: "b1" });

    await hasBooking("s1", "t1");
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await hasBooking("s1", "t1");

    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it("stays bounded: the oldest pair is dropped when the table is full", async () => {
    findFirst.mockResolvedValue({ id: "b" });

    for (let i = 0; i < 5_000; i++) await hasBooking(`s${i}`, "t");
    expect(findFirst).toHaveBeenCalledTimes(5_000);

    await hasBooking("one-more", "t"); // evicts s0
    expect(findFirst).toHaveBeenCalledTimes(5_001);

    await hasBooking("s1", "t"); // still remembered
    expect(findFirst).toHaveBeenCalledTimes(5_001);
    await hasBooking("s0", "t"); // evicted, asks again
    expect(findFirst).toHaveBeenCalledTimes(5_002);
  });
});
