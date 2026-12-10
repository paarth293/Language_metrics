import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { reconcileStaleSessions, withCronLock, reportOpsAlert } = vi.hoisted(() => ({
  reconcileStaleSessions: vi.fn(),
  withCronLock: vi.fn(),
  reportOpsAlert: vi.fn(),
}));

vi.mock("@repo/live-classes", () => ({ reconcileStaleSessions, withCronLock }));
vi.mock("@repo/logger/ops-alert", () => ({ reportOpsAlert }));

import { GET } from "./route";

const call = (auth?: string) =>
  GET(new NextRequest("http://localhost/api/cron/reconcile-sessions", { headers: auth ? { authorization: auth } : {} }));

const CLEAN = { checked: 2, settled: [], failed: [] };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "s3cret");
  withCronLock.mockImplementation(async (_name: string, job: () => Promise<unknown>) => ({ ran: true, result: await job() }));
  reconcileStaleSessions.mockResolvedValue(CLEAN);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/reconcile-sessions", () => {
  it("fails closed when CRON_SECRET is not set, settles nothing, and alerts", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const res = await call("Bearer s3cret");

    expect(res.status).toBe(500);
    expect(reconcileStaleSessions).not.toHaveBeenCalled();
    expect(reportOpsAlert).toHaveBeenCalledWith("cron_failed", expect.objectContaining({ scope: "reconcile-sessions" }));
  });

  it.each([undefined, "", "Bearer wrong", "s3cret", "Bearer s3cre", "Bearer s3cretx", "Basic s3cret", "bearer s3cret"])(
    "refuses authorization %j",
    async (auth) => {
      expect((await call(auth)).status).toBe(401);
      expect(reconcileStaleSessions).not.toHaveBeenCalled();
    },
  );

  it("settles under the reconcile-sessions lock without alerting when clean", async () => {
    const res = await call("Bearer s3cret");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(CLEAN);
    expect(withCronLock).toHaveBeenCalledWith("reconcile-sessions", expect.any(Function));
    expect(reportOpsAlert).not.toHaveBeenCalled();
  });

  it("does nothing when another run holds the lock", async () => {
    withCronLock.mockResolvedValue({ ran: false });

    expect(await (await call("Bearer s3cret")).json()).toEqual({ skipped: "locked" });
  });

  it("alerts when a session fails to settle", async () => {
    reconcileStaleSessions.mockResolvedValue({ ...CLEAN, failed: [{ sessionId: "s1" }] });

    await call("Bearer s3cret");

    expect(reportOpsAlert).toHaveBeenCalledWith("cron_failed", expect.objectContaining({ scope: "reconcile-sessions" }));
  });

  it("answers 500 and alerts when the sweep throws", async () => {
    withCronLock.mockRejectedValue(new Error("db down"));

    expect((await call("Bearer s3cret")).status).toBe(500);
    expect(reportOpsAlert).toHaveBeenCalled();
  });
});
