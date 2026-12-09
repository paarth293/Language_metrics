import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ drain: vi.fn(), lock: vi.fn(), alert: vi.fn() }));
vi.mock("@repo/live-classes", () => ({ drainFinancialEmails: mocks.drain, loadPayoutReceipt: vi.fn(), withCronLock: mocks.lock }));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn() }) }));
vi.mock("@repo/logger/ops-alert", () => ({ reportOpsAlert: mocks.alert }));

import { GET } from "./route";

const call = (auth?: string) => GET(new NextRequest("https://s.test/api/cron/financial-emails", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = "s3cret";
  mocks.lock.mockImplementation(async (_name: string, fn: () => Promise<unknown>) => ({ ran: true, result: await fn() }));
  mocks.drain.mockResolvedValue({ attempted: 2, sent: 2, failed: 0, skipped: 0 });
});

describe("GET /api/cron/financial-emails", () => {
  it("fails closed without a CRON_SECRET and alerts", async () => {
    delete process.env.CRON_SECRET;
    expect((await call("Bearer s3cret")).status).toBe(500);
    expect(mocks.drain).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalled();
  });
  it("rejects a missing or wrong bearer token", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer nope")).status).toBe(401);
    expect(mocks.drain).not.toHaveBeenCalled();
  });
  it("drains the outbox under a lock and reports what happened", async () => {
    const res = await call("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, attempted: 2, sent: 2, failed: 0, skipped: 0 });
    expect(mocks.lock).toHaveBeenCalledWith("financial-emails", expect.any(Function));
  });
  it("skips quietly when another run holds the lock", async () => {
    mocks.lock.mockResolvedValue({ ran: false });
    expect(await (await call("Bearer s3cret")).json()).toEqual({ skipped: "locked" });
  });
  it("answers 500 and alerts if the run throws", async () => {
    mocks.lock.mockRejectedValue(new Error("boom"));
    expect((await call("Bearer s3cret")).status).toBe(500);
    expect(mocks.alert).toHaveBeenCalled();
  });
});
