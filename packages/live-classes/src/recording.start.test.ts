import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
  startClassRecording: vi.fn(),
  stopClassRecording: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  db: { classSession: { findUnique: mocks.findUnique, updateMany: mocks.updateMany, update: mocks.update } },
}));
vi.mock("@repo/livekit/server", () => ({
  startClassRecording: mocks.startClassRecording,
  stopClassRecording: mocks.stopClassRecording,
}));

import { startRecording } from "./recording";

const ID = "9c0c5f0e-2f4a-4c53-9b7a-0d6b1a2c3d4e";
const params = { classSessionId: ID, requestedBy: "teacher-1", role: "TEACHER" as const, mode: "audio" as const };
const liveSession = {
  id: ID,
  status: "ONGOING",
  isRecordingPaid: true,
  recordingStatus: "NONE",
  lkEgressId: null,
  booking: { teacherId: "teacher-1" },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findUnique.mockResolvedValue(liveSession);
  mocks.update.mockResolvedValue({});
});

describe("startRecording", () => {
  it("lets exactly one of two simultaneous requests start an egress", async () => {
    // Both requests read the same unrecorded session, as they would in a double click.
    // The database lets only the first conditional update match.
    let free = true;
    mocks.updateMany.mockImplementation(async () => {
      const won = free;
      free = false;
      return { count: won ? 1 : 0 };
    });
    mocks.startClassRecording.mockResolvedValue({ egressId: "EG_1" });

    const [a, b] = await Promise.all([startRecording(params), startRecording(params)]);

    expect(mocks.startClassRecording).toHaveBeenCalledTimes(1);
    const results = [a, b];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ code: "ALREADY_RECORDING", httpStatus: 409 });
  });

  it("claims only a class with no egress that is not already recording or requested", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.startClassRecording.mockResolvedValue({ egressId: "EG_1" });

    await startRecording(params);

    const { where, data } = mocks.updateMany.mock.calls[0]![0];
    expect(where).toMatchObject({ id: ID, lkEgressId: null });
    expect(where.OR).toEqual([
      { recordingStatus: { in: ["NONE", "FAILED"] } },
      { recordingStatus: "REQUESTED", updatedAt: { lt: expect.any(Date) } },
    ]);
    expect(data).toEqual({ recordingStatus: "REQUESTED", recordingError: null });
  });

  it("records the egress id once the egress has started", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.startClassRecording.mockResolvedValue({ egressId: "EG_1" });

    const result = await startRecording(params);

    expect(result).toMatchObject({ ok: true, egressId: "EG_1" });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: expect.objectContaining({ lkEgressId: "EG_1", recordingStatus: "RECORDING" }),
    });
  });

  it("gives the claim back when storage is not configured, so the teacher can try again", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.startClassRecording.mockRejectedValue(new Error("Recording storage is not configured"));

    const result = await startRecording(params);

    expect(result).toMatchObject({ ok: false, code: "STORAGE_NOT_CONFIGURED", httpStatus: 503 });
    expect(mocks.updateMany).toHaveBeenLastCalledWith({
      where: { id: ID, recordingStatus: "REQUESTED", lkEgressId: null },
      data: { recordingStatus: "NONE" },
    });
  });

  it("marks the class FAILED and rethrows on any other egress error", async () => {
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.startClassRecording.mockRejectedValue(new Error("egress exploded"));

    await expect(startRecording(params)).rejects.toThrow("egress exploded");
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { recordingStatus: "FAILED", recordingError: "egress exploded" },
    });
  });

  it("still refuses a class that already shows a recording, without touching the claim", async () => {
    mocks.findUnique.mockResolvedValue({ ...liveSession, recordingStatus: "RECORDING", lkEgressId: "EG_0" });

    const result = await startRecording(params);

    expect(result).toMatchObject({ ok: false, code: "ALREADY_RECORDING" });
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.startClassRecording).not.toHaveBeenCalled();
  });
});
