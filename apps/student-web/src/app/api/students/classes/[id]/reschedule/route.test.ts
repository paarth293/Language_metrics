import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const SESSION = "5e551011-0000-4000-8000-000000000001";

const mocks = vi.hoisted(() => {
  class BookingError extends Error {
    constructor(readonly code: string, message: string, readonly httpStatus: number) {
      super(message);
    }
  }
  return { BookingError, requireAuth: vi.fn(), reschedule: vi.fn(), invalidate: vi.fn() };
});

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/api-cache", () => ({ invalidateCache: mocks.invalidate }));
vi.mock("@repo/live-classes", () => ({
  BookingError: mocks.BookingError,
  rescheduleClass: mocks.reschedule,
  // The real mapper, reduced to the one error type these tests throw.
  bookingErrorResponse: (e: unknown) =>
    e instanceof mocks.BookingError ? { status: e.httpStatus, body: { code: e.code, error: e.message } } : null,
}));

import { POST } from "./route";

const call = (body: string, id = SESSION) =>
  POST(new NextRequest("http://localhost/api/students/classes/x/reschedule", { method: "POST", body }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: "student-1", role: "STUDENT" } });
  mocks.reschedule.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("student-web POST /api/students/classes/[id]/reschedule", () => {
  it("returns the auth error untouched for a non-student", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await call("{}")).toBe(denied);
    expect(mocks.reschedule).not.toHaveBeenCalled();
  });

  it("reschedules for the signed-in student", async () => {
    const res = await call(JSON.stringify({ newStartTime: "2030-01-01T10:00:00.000Z", studentId: "someone-else" }));
    expect(res.status).toBe(200);
    expect(mocks.reschedule).toHaveBeenCalledWith({
      studentId: "student-1",
      sessionId: SESSION,
      newStart: new Date("2030-01-01T10:00:00.000Z"),
    });
  });

  it.each(["null", "42", '"x"', "{}", '{"newStartTime":""}', '{"newStartTime":5}'])(
    "answers 400 for the body %s instead of failing with a 500",
    async (body) => {
      expect((await call(body)).status).toBe(400);
      expect(mocks.reschedule).not.toHaveBeenCalled();
    }
  );

  it("answers 400 for a body that is not JSON", async () => {
    expect((await call("{oops")).status).toBe(400);
    expect(mocks.reschedule).not.toHaveBeenCalled();
  });

  it("passes a booking error's own status through", async () => {
    mocks.reschedule.mockRejectedValue(new mocks.BookingError("SESSION_NOT_FOUND", "Class session not found.", 404));
    expect((await call(JSON.stringify({ newStartTime: "2030-01-01T10:00:00.000Z" }))).status).toBe(404);
  });
});
