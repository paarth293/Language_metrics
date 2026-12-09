import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, createNotification, cancel, logError, logWarn } = vi.hoisted(() => ({
  findMany: vi.fn(),
  createNotification: vi.fn(),
  cancel: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  db: { booking: { findMany }, notification: { create: createNotification } },
}));
vi.mock("@repo/live-classes", () => {
  class BookingNotCancellableError extends Error {}
  return { BookingNotCancellableError, cancelBookingAndReturnCoins: cancel };
});
vi.mock("@repo/logger", () => ({ log: { error: logError, warn: logWarn } }));

import { BookingNotCancellableError } from "@repo/live-classes";
import {
  TEACHER_UNAVAILABLE_REASON,
  cancelOpenBookingsForTeacher,
  cleanupFailureMessage,
  studentMessage,
} from "./teacher-deactivation";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const booking = (id: string, studentId = `student-${id}`) => ({ id, studentId, teacher: { name: "Asha" } });

beforeEach(() => {
  vi.resetAllMocks();
  createNotification.mockResolvedValue({});
});

describe("cancelOpenBookingsForTeacher", () => {
  it("looks only at this teacher's open bookings", async () => {
    findMany.mockResolvedValue([]);

    await cancelOpenBookingsForTeacher(TEACHER);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teacherId: TEACHER, status: { in: ["PENDING", "CONFIRMED"] } } })
    );
  });

  it("cancels every open booking through the refund path and adds up the coins returned", async () => {
    findMany.mockResolvedValue([booking("b1"), booking("b2")]);
    cancel.mockResolvedValueOnce({ returnedCoins: 300 }).mockResolvedValueOnce({ returnedCoins: 150 });

    const result = await cancelOpenBookingsForTeacher(TEACHER);

    expect(result).toEqual({ cancelled: 2, refundedCoins: 450, failed: [] });
    expect(cancel).toHaveBeenNthCalledWith(1, "b1", TEACHER_UNAVAILABLE_REASON);
    expect(cancel).toHaveBeenNthCalledWith(2, "b2", TEACHER_UNAVAILABLE_REASON);
  });

  it("tells each student their class was cancelled and how many coins came back", async () => {
    findMany.mockResolvedValue([booking("b1", "student-a")]);
    cancel.mockResolvedValue({ returnedCoins: 300 });

    await cancelOpenBookingsForTeacher(TEACHER);

    expect(createNotification).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "student-a",
        type: "BOOKING_UPDATE",
        message: expect.stringContaining("300 coins have been returned"),
      }),
    });
  });

  it("skips a booking that was cancelled or completed in the meantime, without counting it as a failure", async () => {
    findMany.mockResolvedValue([booking("b1"), booking("b2")]);
    cancel.mockRejectedValueOnce(new BookingNotCancellableError("gone")).mockResolvedValueOnce({ returnedCoins: 100 });

    const result = await cancelOpenBookingsForTeacher(TEACHER);

    expect(result).toEqual({ cancelled: 1, refundedCoins: 100, failed: [] });
    expect(createNotification).toHaveBeenCalledTimes(1);
  });

  it("reports a booking whose cancel failed, logs it, and still cancels the rest", async () => {
    findMany.mockResolvedValue([booking("b1"), booking("b2")]);
    cancel.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce({ returnedCoins: 100 });

    const result = await cancelOpenBookingsForTeacher(TEACHER);

    expect(result).toEqual({ cancelled: 1, refundedCoins: 100, failed: ["b1"] });
    expect(logError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ bookingId: "b1" }));
  });

  it("keeps the refund when the notification cannot be written", async () => {
    findMany.mockResolvedValue([booking("b1")]);
    cancel.mockResolvedValue({ returnedCoins: 200 });
    createNotification.mockRejectedValue(new Error("insert failed"));

    const result = await cancelOpenBookingsForTeacher(TEACHER);

    expect(result).toEqual({ cancelled: 1, refundedCoins: 200, failed: [] });
    expect(logWarn).toHaveBeenCalled();
  });

  it("cancels one booking at a time (the serverless pool has one connection)", async () => {
    findMany.mockResolvedValue([booking("b1"), booking("b2")]);
    let inFlight = 0;
    let maxInFlight = 0;
    cancel.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { returnedCoins: 1 };
    });

    await cancelOpenBookingsForTeacher(TEACHER);

    expect(maxInFlight).toBe(1);
  });
});

describe("messages", () => {
  it("names the teacher and the coins, and never gives a reason", () => {
    expect(studentMessage("Asha", 300)).toBe(
      "Asha is no longer available, so your upcoming class was cancelled. 300 coins have been returned to your wallet. You can book another teacher at any time."
    );
  });

  it("leaves out the coins sentence when nothing was taken", () => {
    expect(studentMessage(null, 0)).not.toContain("coins");
    expect(studentMessage(null, 0)).toContain("Your teacher is no longer available");
  });

  it("tells the admin how many bookings are still open and that retrying is safe", () => {
    expect(cleanupFailureMessage(1)).toContain("1 booking could not");
    expect(cleanupFailureMessage(3)).toContain("3 bookings could not");
    expect(cleanupFailureMessage(3)).toContain("again to retry");
  });
});
