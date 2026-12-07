import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), stopRecording: vi.fn() }));

vi.mock("@repo/database", () => ({
  db: { classSession: { findUnique: mocks.findUnique } },
  isTransientDbError: () => false,
}));
vi.mock("@repo/logger", () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@repo/livekit", () => ({
  QUALITY_PROFILES: {},
  isLiveKitConfigured: () => true,
  settleSession: vi.fn(),
  computeBillableWindow: vi.fn(),
  determineNoShow: vi.fn(),
}));
vi.mock("@repo/livekit/server", () => ({
  endClassRoom: vi.fn(),
  ensureClassRoom: vi.fn(),
  mintClassToken: vi.fn(),
}));
vi.mock("./access", () => ({ evaluateJoin: vi.fn() }));
vi.mock("./usage", () => ({ checkBudgetGate: vi.fn() }));
vi.mock("./settlement", () => ({ bookingWasNeverPaid: vi.fn(), settleClassSession: vi.fn() }));
vi.mock("./recording", () => ({ startRecording: vi.fn(), stopRecording: mocks.stopRecording }));

import { handleStopRecording } from "./handlers";

const SESSION = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stopRecording.mockResolvedValue(undefined);
  mocks.findUnique.mockResolvedValue({ booking: { teacherId: "teacher-1" } });
});

describe("handleStopRecording", () => {
  it("lets the teacher of the class stop its recording", async () => {
    const res = await handleStopRecording({ userId: "teacher-1", role: "TEACHER" }, SESSION);

    expect(res).toEqual({ status: 200, body: { stopped: true } });
    expect(mocks.stopRecording).toHaveBeenCalledWith(SESSION);
  });

  it("refuses a different teacher, who could otherwise cut off someone else's recording", async () => {
    const res = await handleStopRecording({ userId: "teacher-2", role: "TEACHER" }, SESSION);

    expect(res.status).toBe(403);
    expect(mocks.stopRecording).not.toHaveBeenCalled();
  });

  it("lets an admin stop any class's recording", async () => {
    const res = await handleStopRecording({ userId: "admin-1", role: "ADMIN" }, SESSION);

    expect(res.status).toBe(200);
    expect(mocks.stopRecording).toHaveBeenCalledWith(SESSION);
  });

  it("refuses students without reading the database", async () => {
    const res = await handleStopRecording({ userId: "student-1", role: "STUDENT" }, SESSION);

    expect(res.status).toBe(403);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.stopRecording).not.toHaveBeenCalled();
  });

  it("reports an unknown class as 404", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const res = await handleStopRecording({ userId: "teacher-1", role: "TEACHER" }, SESSION);

    expect(res.status).toBe(404);
    expect(mocks.stopRecording).not.toHaveBeenCalled();
  });
});
