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

describe("rotateRefreshSessionWithGrace", () => {
  it("allows concurrent rotation within the 15s grace window and rejects replay afterward", async () => {
    vi.useFakeTimers();
    const {
      storeRefreshSession,
      rotateRefreshSessionWithGrace,
      revokeAllRefreshSessions,
      verifyRefreshSession,
    } = await import("./redis-session");

    await storeRefreshSession("user-1", "sid-old");

    const first = await rotateRefreshSessionWithGrace("user-1", "sid-old", "sid-win");
    expect(first).toEqual({ status: "rotated", sessionId: "sid-win" });

    // Second tab / parallel fetch arrives 50ms later with sid-old:
    vi.advanceTimersByTime(50);
    const second = await rotateRefreshSessionWithGrace("user-1", "sid-old", "sid-lose");
    expect(second).toEqual({ status: "grace", sessionId: "sid-win" });
    expect(await verifyRefreshSession("user-1", "sid-win")).not.toBeNull();

    // After 16 seconds, the grace window expires -> replay detected:
    vi.advanceTimersByTime(16_000);
    const late = await rotateRefreshSessionWithGrace("user-1", "sid-old", "sid-late");
    expect(late).toEqual({ status: "reused" });

    // Revoking all sessions also invalidates any active grace record:
    const third = await rotateRefreshSessionWithGrace("user-1", "sid-win", "sid-next");
    expect(third).toEqual({ status: "rotated", sessionId: "sid-next" });
    await revokeAllRefreshSessions("user-1");
    const afterRevoke = await rotateRefreshSessionWithGrace("user-1", "sid-win", "sid-after-revoke");
    expect(afterRevoke).toEqual({ status: "reused" });
  });
});
