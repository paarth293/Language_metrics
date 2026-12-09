import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireApiAdmin: vi.fn(),
  auditLog: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  queryRaw: vi.fn(),
  returnFailedPayout: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({ requireApiAdmin: mocks.requireApiAdmin }));
vi.mock("@/lib/audit", () => ({ auditLog: mocks.auditLog }));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn() }) }));
vi.mock("@repo/database", () => {
  const tx = { $queryRaw: mocks.queryRaw, payout: { findUnique: mocks.findUnique, update: mocks.update } };
  return { db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) }, isTransientDbError: () => false };
});
vi.mock("@repo/live-classes", () => ({
  canTransitionPayout: (from: string, to: string) =>
    from === to || (from === "PENDING" && (to === "PAID" || to === "FAILED")) || (from === "PAID" && to === "FAILED"),
  returnFailedPayout: mocks.returnFailedPayout,
}));

import { PATCH } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const TEACHER = "22222222-2222-4222-8222-222222222222";
const patch = (body: unknown) =>
  PATCH(new Request(`https://admin.test/api/payouts/${ID}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: ID }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireApiAdmin.mockResolvedValue({ ok: true, admin: { id: "admin-1" } });
  mocks.queryRaw.mockResolvedValue([]);
  mocks.findUnique.mockResolvedValue({ id: ID, teacherId: TEACHER, amount: 250, status: "PENDING", transactionRef: "ref-1" });
  mocks.update.mockResolvedValue({});
});

describe("PATCH /api/payouts/[id]", () => {
  it("rejects a caller without payouts:manage before touching anything", async () => {
    mocks.requireApiAdmin.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await patch({ status: "PAID" })).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("locks the payout row, then marks a pending payout paid, keeping its reference", async () => {
    const res = await patch({ status: "PAID" });
    expect(res.status).toBe(200);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: ID }, data: { status: "PAID", transactionRef: "ref-1" } });
    expect(mocks.returnFailedPayout).not.toHaveBeenCalled();
    expect(mocks.auditLog).toHaveBeenCalledWith(expect.anything(), "MARK_PAYOUT_PAID", ID, expect.anything());
  });

  it("a failed payout gives the money back on the ledger, in the same transaction", async () => {
    const res = await patch({ status: "FAILED", transactionRef: "bank-returned" });
    expect(res.status).toBe(200);
    expect(mocks.returnFailedPayout).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: ID, teacherId: TEACHER, amount: 250 }));
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: ID }, data: { status: "FAILED", transactionRef: "bank-returned" } });
  });

  it("refuses to resurrect a failed payout, and writes nothing", async () => {
    mocks.findUnique.mockResolvedValue({ id: ID, teacherId: TEACHER, amount: 250, status: "FAILED", transactionRef: null });
    const res = await patch({ status: "PAID" });
    expect(res.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.returnFailedPayout).not.toHaveBeenCalled();
    expect(mocks.auditLog).not.toHaveBeenCalled();
  });

  it("marking an already failed payout failed again returns nothing a second time", async () => {
    mocks.findUnique.mockResolvedValue({ id: ID, teacherId: TEACHER, amount: 250, status: "FAILED", transactionRef: null });
    const res = await patch({ status: "FAILED" });
    expect(res.status).toBe(200);
    expect(mocks.returnFailedPayout).not.toHaveBeenCalled();
  });

  it("404s an unknown payout and 400s an invalid status", async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect((await patch({ status: "PAID" })).status).toBe(404);
    expect((await patch({ status: "PENDING" })).status).toBe(400);
  });
});
