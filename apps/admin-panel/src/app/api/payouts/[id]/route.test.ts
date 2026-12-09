import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class PayoutError extends Error {
    constructor(message: string, readonly code: string) {
      super(message);
    }
  }
  return {
    PayoutError,
    requireApiAdmin: vi.fn(),
    auditLog: vi.fn(),
    rateLimit: vi.fn(),
    markPayoutProcessing: vi.fn(),
    confirmPayoutPaid: vi.fn(),
    failPayout: vi.fn(),
    cancelPayout: vi.fn(),
  };
});

vi.mock("@/lib/api-auth", () => ({ requireApiAdmin: mocks.requireApiAdmin }));
vi.mock("@/lib/audit", () => ({ auditLog: mocks.auditLog }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn() }) }));
vi.mock("@repo/database", () => ({ isTransientDbError: () => false }));
vi.mock("@repo/live-classes", () => ({
  PayoutError: mocks.PayoutError,
  markPayoutProcessing: mocks.markPayoutProcessing,
  confirmPayoutPaid: mocks.confirmPayoutPaid,
  failPayout: mocks.failPayout,
  cancelPayout: mocks.cancelPayout,
}));

import { PATCH } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const patch = (body: unknown, id = ID) =>
  PATCH(new Request(`https://admin.test/api/payouts/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireApiAdmin.mockResolvedValue({ ok: true, admin: { id: "admin-1" } });
  mocks.rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  mocks.markPayoutProcessing.mockResolvedValue({ status: "PROCESSING" });
  mocks.confirmPayoutPaid.mockResolvedValue({ payout: { status: "PAID", amount: 250, transactionRef: "UTR123456", receiptNumber: "LMR/2026-27/000001" }, replayed: false });
  mocks.failPayout.mockResolvedValue({ payout: { status: "FAILED" }, replayed: false });
  mocks.cancelPayout.mockResolvedValue({ payout: { status: "CANCELLED" }, replayed: false });
});

describe("PATCH /api/payouts/[id]", () => {
  it("rejects a caller without payouts:manage before touching anything", async () => {
    mocks.requireApiAdmin.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await patch({ action: "paid", utr: "UTR123456" })).status).toBe(403);
    expect(mocks.confirmPayoutPaid).not.toHaveBeenCalled();
  });

  it("is rate limited", async () => {
    mocks.rateLimit.mockResolvedValue({ ok: false, retryAfterMs: 5000 });
    const res = await patch({ action: "processing" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("5");
    expect(mocks.markPayoutProcessing).not.toHaveBeenCalled();
  });

  it("confirms a payout paid with the UTR the admin typed, and audits it", async () => {
    const res = await patch({ action: "paid", utr: "UTR123456" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "PAID", replayed: false });
    expect(mocks.confirmPayoutPaid).toHaveBeenCalledWith({ payoutId: ID, adminId: "admin-1", utr: "UTR123456", paidAt: undefined });
    expect(mocks.auditLog).toHaveBeenCalledWith(expect.anything(), "PAYOUT_CONFIRMED_PAID", ID, expect.objectContaining({ utr: "UTR123456", amount: 250 }));
  });

  it("will not mark paid without a UTR: the old status-only request is refused", async () => {
    expect((await patch({ action: "paid" })).status).toBe(400);
    expect((await patch({ status: "PAID" })).status).toBe(400);
    expect(mocks.confirmPayoutPaid).not.toHaveBeenCalled();
  });

  it("fail and cancel need a reason; processing needs nothing", async () => {
    expect((await patch({ action: "failed", reason: "x" })).status).toBe(400);
    expect((await patch({ action: "cancelled" })).status).toBe(400);
    expect((await patch({ action: "failed", reason: "Beneficiary account closed" })).status).toBe(200);
    expect((await patch({ action: "cancelled", reason: "Created by mistake" })).status).toBe(200);
    expect((await patch({ action: "processing" })).status).toBe(200);
  });

  it("a repeat that the workflow reports as a replay is not audited twice", async () => {
    mocks.failPayout.mockResolvedValue({ payout: { status: "FAILED" }, replayed: true });
    const res = await patch({ action: "failed", reason: "Beneficiary account closed" });
    expect(res.status).toBe(200);
    expect(mocks.auditLog).not.toHaveBeenCalled();
  });

  it("maps workflow refusals to HTTP statuses and writes no audit", async () => {
    mocks.confirmPayoutPaid.mockRejectedValue(new mocks.PayoutError("This UTR is already recorded.", "DUPLICATE_UTR"));
    expect((await patch({ action: "paid", utr: "UTR123456" })).status).toBe(409);
    mocks.confirmPayoutPaid.mockRejectedValue(new mocks.PayoutError("Payout not found.", "PAYOUT_NOT_FOUND"));
    expect((await patch({ action: "paid", utr: "UTR123456" })).status).toBe(404);
    mocks.cancelPayout.mockRejectedValue(new mocks.PayoutError("cannot", "INVALID_TRANSITION"));
    expect((await patch({ action: "cancelled", reason: "too late now" })).status).toBe(409);
    expect(mocks.auditLog).not.toHaveBeenCalled();
  });

  it("404s a malformed id without calling the workflow", async () => {
    expect((await patch({ action: "processing" }, "nope")).status).toBe(404);
    expect(mocks.markPayoutProcessing).not.toHaveBeenCalled();
  });

  it("does not leak unexpected errors", async () => {
    mocks.markPayoutProcessing.mockRejectedValue(new Error("connection string postgres://secret"));
    const res = await patch({ action: "processing" });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});
