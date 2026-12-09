import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { eraseDueAccounts, withCronLock, reportOpsAlert } = vi.hoisted(() => ({
  eraseDueAccounts: vi.fn(),
  withCronLock: vi.fn(),
  reportOpsAlert: vi.fn(),
}));

vi.mock("@repo/live-classes", () => ({ eraseDueAccounts, withCronLock }));
vi.mock("@repo/logger/ops-alert", () => ({ reportOpsAlert }));

import { GET } from "./route";

const call = (auth?: string) =>
  GET(new NextRequest("http://localhost/api/cron/erase-accounts", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "s3cret");
  withCronLock.mockImplementation(async (_name: string, job: () => Promise<unknown>) => ({ ran: true, result: await job() }));
  eraseDueAccounts.mockResolvedValue({ erased: 2, failed: 0, budgetExhausted: false });
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/erase-accounts", () => {
  it("fails closed when CRON_SECRET is not set, erases nothing, and alerts", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const res = await call("Bearer s3cret");

    expect(res.status).toBe(500);
    expect(eraseDueAccounts).not.toHaveBeenCalled();
    expect(reportOpsAlert).toHaveBeenCalled();
  });

  it.each([undefined, "Bearer wrong", "s3cret"])("refuses authorization %j", async (auth) => {
    expect((await call(auth)).status).toBe(401);
    expect(eraseDueAccounts).not.toHaveBeenCalled();
  });

  it("erases under the erase-accounts lock and reports the counts", async () => {
    const res = await call("Bearer s3cret");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ erased: 2, failed: 0, budgetExhausted: false });
    expect(withCronLock).toHaveBeenCalledWith("erase-accounts", expect.any(Function));
    expect(reportOpsAlert).not.toHaveBeenCalled();
  });

  it("does nothing when another run holds the lock", async () => {
    withCronLock.mockResolvedValue({ ran: false });

    const res = await call("Bearer s3cret");

    expect(await res.json()).toEqual({ skipped: "locked" });
  });

  it("alerts a person when an account could not be erased", async () => {
    eraseDueAccounts.mockResolvedValue({ erased: 1, failed: 1, budgetExhausted: false });

    await call("Bearer s3cret");

    expect(reportOpsAlert).toHaveBeenCalledWith("cron_failed", expect.objectContaining({ scope: "erase-accounts" }));
  });

  it("answers 500 and alerts when the run throws", async () => {
    withCronLock.mockRejectedValue(new Error("db down"));

    const res = await call("Bearer s3cret");

    expect(res.status).toBe(500);
    expect(reportOpsAlert).toHaveBeenCalled();
  });
});
