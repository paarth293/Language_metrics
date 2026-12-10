import { describe, expect, it, vi } from "vitest";
import type { Tx } from "@repo/database";
import { closeBookingIfNoSessionsLeft, effectiveBookingStatus } from "./booking-status";

const close = async (...statuses: string[]) => {
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const tx = {
    classSession: { findMany: async () => statuses.map((status) => ({ status })) },
    booking: { updateMany },
  };
  await closeBookingIfNoSessionsLeft("booking-1", tx as unknown as Tx);
  return updateMany;
};

const closedAs = (status: string) => ({
  where: { id: "booking-1", status: { in: ["PENDING", "CONFIRMED"] } },
  data: { status },
});

describe("closeBookingIfNoSessionsLeft", () => {
  it("cancels a booking whose only class was cancelled", async () => {
    expect(await close("CANCELLED")).toHaveBeenCalledWith(closedAs("CANCELLED"));
  });

  it("completes a booking that was partly taught before the rest was cancelled", async () => {
    expect(await close("COMPLETED", "CANCELLED")).toHaveBeenCalledWith(closedAs("COMPLETED"));
  });

  it.each(["SCHEDULED", "ONGOING"])("leaves a booking open while a class is %s", async (live) => {
    expect(await close("CANCELLED", live)).not.toHaveBeenCalled();
  });

  it("leaves a booking with no sessions alone", async () => {
    expect(await close()).not.toHaveBeenCalled();
  });
});

describe("effectiveBookingStatus", () => {
  const cancelled = [{ status: "CANCELLED" }];

  it.each(["PENDING", "CONFIRMED"])("reports a %s booking with every class cancelled as cancelled", (s) => {
    expect(effectiveBookingStatus(s, cancelled)).toBe("CANCELLED");
  });

  it("keeps the stored status otherwise", () => {
    expect(effectiveBookingStatus("CONFIRMED", [])).toBe("CONFIRMED");
    expect(effectiveBookingStatus("CONFIRMED", [...cancelled, { status: "SCHEDULED" }])).toBe("CONFIRMED");
    expect(effectiveBookingStatus("COMPLETED", cancelled)).toBe("COMPLETED");
  });
});
