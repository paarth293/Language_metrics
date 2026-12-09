import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const BOOKING = "b0000011-0000-4000-8000-000000000001";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  findUnique: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({ prisma: { booking: { findUnique: mocks.findUnique } } }));
vi.mock("@repo/live-classes", async () => {
  // The real isUuid, imported by path: the package only exports its index, which drags in the
  // whole service layer, and a hand-copied regex here could drift from the one under test.
  const ids = await vi.importActual<{ isUuid: (v: unknown) => boolean }>(
    "../../../../../../../../../packages/live-classes/src/ids"
  );
  // The real cancel window too, so the route is tested against the shared rule, not a copy.
  const window = await vi.importActual<Record<string, unknown>>(
    "../../../../../../../../../packages/live-classes/src/cancel-window"
  );
  const actual = { ...ids, ...window };
  class BookingNotCancellableError extends Error {}
  return { ...actual, BookingNotCancellableError, cancelBookingAndReturnCoins: mocks.cancel };
});

import { POST } from "./route";

const call = (id: string) =>
  POST(new NextRequest("http://localhost/api/students/classes/x/cancel", { method: "POST" }), {
    params: Promise.resolve({ id }),
  });

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: STUDENT, role: "STUDENT" } });
  mocks.findUnique.mockResolvedValue({
    id: BOOKING,
    studentId: STUDENT,
    status: "CONFIRMED",
    sessions: [{ scheduledStart: hoursFromNow(48) }],
  });
  mocks.cancel.mockResolvedValue(undefined);
});

describe("POST /api/students/classes/[id]/cancel", () => {
  it("returns the auth error untouched when the caller is not a student", async () => {
    const denied = new Response(null, { status: 403 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await call(BOOKING)).toBe(denied);
    expect(mocks.requireAuth).toHaveBeenCalledWith(expect.anything(), "STUDENT");
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("answers 404, not 500, for an id that is not a UUID", async () => {
    const res = await call("abc");
    expect(res.status).toBe(404);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("answers 404 for a booking that does not exist", async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect((await call(BOOKING)).status).toBe(404);
  });

  it("refuses another student's booking and does not cancel it", async () => {
    mocks.findUnique.mockResolvedValue({ id: BOOKING, studentId: OTHER, status: "CONFIRMED", sessions: [] });
    expect((await call(BOOKING)).status).toBe(403);
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("refuses a booking inside the cancel window", async () => {
    mocks.findUnique.mockResolvedValue({
      id: BOOKING,
      studentId: STUDENT,
      status: "CONFIRMED",
      sessions: [{ scheduledStart: hoursFromNow(3) }],
    });
    expect((await call(BOOKING)).status).toBe(409);
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it.each(["CANCELLED", "COMPLETED"])("refuses a booking that is already %s", async (status) => {
    mocks.findUnique.mockResolvedValue({ id: BOOKING, studentId: STUDENT, status, sessions: [] });
    expect((await call(BOOKING)).status).toBe(400);
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("cancels the caller's own booking outside the window", async () => {
    const res = await call(BOOKING);
    expect(res.status).toBe(200);
    expect(mocks.cancel).toHaveBeenCalledWith(BOOKING, expect.stringContaining("Cancelled booking"));
  });

  it("reports an unexpected failure as 500", async () => {
    mocks.cancel.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call(BOOKING)).status).toBe(500);
  });
});
