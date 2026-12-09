import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireApiAdmin, findUnique, update, cleanup, invalidate, auditLog, securityEvent } = vi.hoisted(() => ({
  requireApiAdmin: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  cleanup: vi.fn(),
  invalidate: vi.fn(),
  auditLog: vi.fn(),
  securityEvent: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({ requireApiAdmin }));
vi.mock("@repo/database", () => ({
  db: { teacherProfile: { findUnique, update } },
  isTransientDbError: () => false,
}));
vi.mock("@/lib/session", () => ({ invalidateAllUserSessions: invalidate }));
vi.mock("@/lib/audit", () => ({ auditLog, recordSecurityEvent: securityEvent }));
vi.mock("@/lib/teacher-deactivation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/teacher-deactivation")>()),
  cancelOpenBookingsForTeacher: cleanup,
}));

import { POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const call = (action: string) =>
  POST(
    new Request(`http://localhost/api/teachers/${ID}/status`, { method: "POST", body: JSON.stringify({ action }) }),
    { params: Promise.resolve({ id: ID }) }
  );

beforeEach(() => {
  vi.resetAllMocks();
  requireApiAdmin.mockResolvedValue({ ok: true, admin: { id: "admin-1" } });
  findUnique.mockResolvedValue({ userId: ID, name: "Asha" });
  update.mockResolvedValue({});
  invalidate.mockResolvedValue(undefined);
});

describe("POST /api/teachers/[id]/status", () => {
  it.each(["suspend", "ban"])("%s cancels and refunds the teacher's open bookings and signs them out", async (action) => {
    cleanup.mockResolvedValue({ cancelled: 2, refundedCoins: 450, failed: [] });

    const res = await call(action);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, action, bookings: { cancelled: 2, refundedCoins: 450, failed: [] } });
    expect(update).toHaveBeenCalledWith({ where: { userId: ID }, data: { status: "REJECTED" } });
    expect(cleanup).toHaveBeenCalledWith(ID);
    expect(invalidate).toHaveBeenCalledWith(ID);
  });

  it("changes the status before cancelling, so no new booking can slip in during the cleanup", async () => {
    cleanup.mockResolvedValue({ cancelled: 0, refundedCoins: 0, failed: [] });

    await call("suspend");

    expect(update.mock.invocationCallOrder[0]).toBeLessThan(cleanup.mock.invocationCallOrder[0]);
  });

  it("records the refund totals in the audit log", async () => {
    cleanup.mockResolvedValue({ cancelled: 1, refundedCoins: 300, failed: [] });

    await call("suspend");

    expect(auditLog).toHaveBeenCalledWith(
      expect.anything(),
      "SUSPEND_TEACHER",
      ID,
      expect.objectContaining({ bookingsCancelled: 1, coinsRefunded: 300, bookingsFailed: [] })
    );
  });

  it("answers 500 and says to retry when some bookings are still open", async () => {
    cleanup.mockResolvedValue({ cancelled: 1, refundedCoins: 100, failed: ["b2"] });

    const res = await call("ban");
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.ok).toBe(false);
    expect(body.message).toContain("could not be cancelled");
    expect(body.bookings.failed).toEqual(["b2"]);
  });

  it("reactivating touches no bookings and signs nobody out", async () => {
    const res = await call("reactivate");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, action: "reactivate" });
    expect(cleanup).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown teacher, with no side effects", async () => {
    findUnique.mockResolvedValue(null);

    const res = await call("suspend");

    expect(res.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("refuses a caller without teachers:manage before touching anything", async () => {
    requireApiAdmin.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });

    expect((await call("suspend")).status).toBe(403);
    expect(findUnique).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });
});
