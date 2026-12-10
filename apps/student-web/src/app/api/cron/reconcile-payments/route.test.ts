import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { reconcilePaymentOrders, withCronLock, reportOpsAlert } = vi.hoisted(() => ({
  reconcilePaymentOrders: vi.fn(),
  withCronLock: vi.fn(),
  reportOpsAlert: vi.fn(),
}));

vi.mock("@repo/live-classes", () => ({ reconcilePaymentOrders, withCronLock }));
vi.mock("@repo/logger/ops-alert", () => ({ reportOpsAlert }));

import { GET } from "./route";

const call = (auth?: string) =>
  GET(new NextRequest("http://localhost/api/cron/reconcile-payments", { headers: auth ? { authorization: auth } : {} }));

const CLEAN = { checked: 3, settled: [], expired: [], failed: [], stuck: [] };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "s3cret");
  withCronLock.mockImplementation(async (_name: string, job: () => Promise<unknown>) => ({ ran: true, result: await job() }));
  reconcilePaymentOrders.mockResolvedValue(CLEAN);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/reconcile-payments", () => {
  it("fails closed when CRON_SECRET is not set, sweeps nothing, and alerts", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const res = await call("Bearer s3cret");

    expect(res.status).toBe(500);
    expect(reconcilePaymentOrders).not.toHaveBeenCalled();
    expect(reportOpsAlert).toHaveBeenCalledWith("cron_failed", expect.objectContaining({ scope: "reconcile-payments" }));
  });

  it.each([undefined, "", "Bearer wrong", "s3cret", "Bearer s3cre", "Bearer s3cretx", "Basic s3cret", "bearer s3cret"])(
    "refuses authorization %j",
    async (auth) => {
      expect((await call(auth)).status).toBe(401);
      expect(reconcilePaymentOrders).not.toHaveBeenCalled();
    },
  );

  it("sweeps under the reconcile-payments lock", async () => {
    const res = await call("Bearer s3cret");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(CLEAN);
    expect(withCronLock).toHaveBeenCalledWith("reconcile-payments", expect.any(Function));
  });

  it("does nothing when another run holds the lock", async () => {
    withCronLock.mockResolvedValue({ ran: false });

    expect(await (await call("Bearer s3cret")).json()).toEqual({ skipped: "locked" });
    expect(reconcilePaymentOrders).not.toHaveBeenCalled();
  });

  it("does not alert on a clean sweep", async () => {
    await call("Bearer s3cret");
    expect(reportOpsAlert).not.toHaveBeenCalled();
  });

  it.each([
    { failed: [{ orderId: "o1", error: "boom" }], stuck: [] },
    { failed: [], stuck: ["o2"] },
  ])("alerts a person when orders need attention (%j)", async (extra) => {
    reconcilePaymentOrders.mockResolvedValue({ ...CLEAN, ...extra });

    await call("Bearer s3cret");

    expect(reportOpsAlert).toHaveBeenCalledWith("cron_failed", expect.objectContaining({ scope: "reconcile-payments" }));
  });

  it("answers 500 and alerts when the sweep throws", async () => {
    withCronLock.mockRejectedValue(new Error("db down"));

    const res = await call("Bearer s3cret");

    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("db down");
    expect(reportOpsAlert).toHaveBeenCalled();
  });
});
