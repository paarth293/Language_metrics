import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("REDIS_URL", "");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("rotateRefreshSessionWithGrace (student-web)", () => {
  it("keeps a late request inside the grace window when the session rotated twice in that window", async () => {
    vi.useFakeTimers();
    const { storeRefreshSession, rotateRefreshSessionWithGrace, verifyRefreshSession } = await import("./redis-session");

    await storeRefreshSession("user-2", "sid-old");
    expect(await rotateRefreshSessionWithGrace("user-2", "sid-old", "sid-a")).toEqual({
      status: "rotated",
      sessionId: "sid-a",
    });

    vi.advanceTimersByTime(5_000);
    expect(await rotateRefreshSessionWithGrace("user-2", "sid-a", "sid-b")).toEqual({
      status: "rotated",
      sessionId: "sid-b",
    });

    vi.advanceTimersByTime(1_000);
    const late = await rotateRefreshSessionWithGrace("user-2", "sid-old", "sid-c");
    expect(late).toEqual({ status: "grace", sessionId: "sid-b" });
    expect(await verifyRefreshSession("user-2", "sid-b")).not.toBeNull();
  });
});
