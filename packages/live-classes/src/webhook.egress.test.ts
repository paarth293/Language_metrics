import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
  webhookCreate: vi.fn(),
  webhookUpdate: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  db: {
    classSession: { updateMany: mocks.updateMany },
    webhookEvent: { create: mocks.webhookCreate, update: mocks.webhookUpdate },
  },
}));

import { roomNameForSession } from "@repo/livekit";
import { handleLiveKitWebhook } from "./webhook";

const ID = "9c0c5f0e-2f4a-4c53-9b7a-0d6b1a2c3d4e";

const egressEvent = (event: string) =>
  ({
    event,
    id: `${event}-1`,
    createdAt: 1_800_000_000,
    egressInfo: { egressId: "EG_1", roomName: roomNameForSession(ID) },
  }) as never;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.webhookCreate.mockResolvedValue({});
  mocks.webhookUpdate.mockResolvedValue({});
});

describe("egress progress events", () => {
  it.each(["egress_started", "egress_updated"])(
    "%s may only move a class that is not yet finished with its recording to RECORDING",
    async (event) => {
      await handleLiveKitWebhook(egressEvent(event));

      expect(mocks.updateMany).toHaveBeenCalledTimes(1);
      expect(mocks.updateMany).toHaveBeenCalledWith({
        where: { id: ID, recordingStatus: { in: ["NONE", "REQUESTED", "RECORDING"] } },
        data: { lkEgressId: "EG_1", recordingStatus: "RECORDING" },
      });
    }
  );

  it("never lists PROCESSING, AVAILABLE or FAILED as a state it may overwrite", async () => {
    await handleLiveKitWebhook(egressEvent("egress_updated"));

    const allowed: string[] = mocks.updateMany.mock.calls[0]![0].where.recordingStatus.in;
    for (const finished of ["PROCESSING", "AVAILABLE", "FAILED"]) expect(allowed).not.toContain(finished);
  });
});
