import { beforeEach, describe, expect, it, vi } from "vitest";

// A malformed id must be answered before anything reaches Prisma: with a
// @db.Uuid column the engine throws on it, and that used to surface as a 500.
const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  evaluateJoin: vi.fn(),
  startRecording: vi.fn(),
  stopRecording: vi.fn(),
}));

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
vi.mock("./access", () => ({ evaluateJoin: mocks.evaluateJoin }));
vi.mock("./usage", () => ({ checkBudgetGate: vi.fn() }));
vi.mock("./settlement", () => ({ bookingWasNeverPaid: vi.fn(), settleClassSession: vi.fn() }));
vi.mock("./recording", () => ({ startRecording: mocks.startRecording, stopRecording: mocks.stopRecording }));

import {
  handleEndClass,
  handleMeter,
  handleSessionStatus,
  handleStartRecording,
  handleStopRecording,
  handleTokenRequest,
} from "./handlers";

const student = { userId: "student-1", role: "STUDENT" as const };
const teacher = { userId: "teacher-1", role: "TEACHER" as const };
const BAD_IDS = ["abc", "1", "not-a-uuid", "11111111-1111-4111-8111-11111111111g"];

beforeEach(() => {
  vi.clearAllMocks();
  // Behave like the real engine for a malformed id, should a guard ever be dropped.
  mocks.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    if (!/^[0-9a-f-]{36}$/i.test(where.id)) throw new Error("P2023: Error creating UUID");
    return null;
  });
});

describe("live handlers: malformed class id", () => {
  it.each(BAD_IDS)("status answers 404 for %j without a query", async (id) => {
    const res = await handleSessionStatus(student, id);
    expect(res.status).toBe(404);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it.each(BAD_IDS)("meter answers 404 for %j without a query", async (id) => {
    const res = await handleMeter(student, id);
    expect(res.status).toBe(404);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it.each(BAD_IDS)("end answers 404 for %j without a query", async (id) => {
    const res = await handleEndClass(teacher, id);
    expect(res.status).toBe(404);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it.each(BAD_IDS)("stop-recording answers 404 for %j without a query", async (id) => {
    const res = await handleStopRecording(teacher, id);
    expect(res.status).toBe(404);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it.each(BAD_IDS)("start-recording answers 404 for %j and never starts egress", async (id) => {
    const res = await handleStartRecording(teacher, id, "audio");
    expect(res.status).toBe(404);
    expect(mocks.startRecording).not.toHaveBeenCalled();
  });

  it.each(BAD_IDS)("token answers 404 SESSION_NOT_FOUND for %j without evaluating the join", async (id) => {
    const res = await handleTokenRequest(student, { classSessionId: id });
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: "SESSION_NOT_FOUND" });
    expect(mocks.evaluateJoin).not.toHaveBeenCalled();
  });

  it("token keeps answering 400 when the id is missing altogether", async () => {
    expect((await handleTokenRequest(student, {})).status).toBe(400);
    expect((await handleTokenRequest(student, { classSessionId: "" })).status).toBe(400);
  });

  it("still looks up a well-formed id and reports a missing class as 404", async () => {
    const res = await handleSessionStatus(student, "11111111-1111-4111-8111-111111111111");
    expect(res.status).toBe(404);
    expect(mocks.findUnique).toHaveBeenCalledTimes(1);
  });
});
