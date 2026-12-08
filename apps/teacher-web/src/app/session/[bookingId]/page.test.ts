import { beforeEach, describe, expect, it, vi } from "vitest";

const BOOKING = "b0000011-0000-4000-8000-000000000001";
const SESSION = "5e551011-0000-4000-8000-000000000001";
const STUDENT = "11111111-1111-4111-8111-111111111111";
const TEACHER = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  viewer: vi.fn(),
}));

// next/navigation's redirect and notFound end rendering by throwing.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/db", () => ({ db: { classSession: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/server-viewer", () => ({ getServerViewer: mocks.viewer }));

import LegacySessionPage from "./page";

const render = (bookingId: string) => LegacySessionPage({ params: Promise.resolve({ bookingId }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.viewer.mockResolvedValue({ userId: STUDENT, role: "STUDENT" });
  mocks.findFirst.mockResolvedValue({ id: SESSION });
});

describe("legacy /session/[bookingId]", () => {
  it("is a 404 for an id that is not a UUID, without querying the database", async () => {
    await expect(render("abc")).rejects.toThrow("NOT_FOUND");
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it("sends a student to the classroom inside the student portal", async () => {
    await expect(render(BOOKING)).rejects.toThrow(`REDIRECT:/student/live/${SESSION}`);
  });

  it("sends a teacher to the shared classroom page", async () => {
    mocks.viewer.mockResolvedValue({ userId: TEACHER, role: "TEACHER" });
    await expect(render(BOOKING)).rejects.toThrow(`REDIRECT:/live/${SESSION}`);
  });

  it("only looks at sessions of bookings the caller is a participant of", async () => {
    await expect(render(BOOKING)).rejects.toThrow("REDIRECT");
    for (const [args] of mocks.findFirst.mock.calls) {
      expect(args.where.booking).toEqual({ OR: [{ studentId: STUDENT }, { teacherId: STUDENT }] });
    }
  });

  it("does not narrow the lookup for an admin", async () => {
    mocks.viewer.mockResolvedValue({ userId: "admin-1", role: "ADMIN" });
    await expect(render(BOOKING)).rejects.toThrow("REDIRECT");
    expect(mocks.findFirst.mock.calls[0][0].where.booking).toBeUndefined();
  });

  it("returns a student whose booking has no open session to their own class list, not a teacher page", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(render(BOOKING)).rejects.toThrow("REDIRECT:/student/classes");
  });

  it("returns a teacher with nothing to join to the teacher session list", async () => {
    mocks.viewer.mockResolvedValue({ userId: TEACHER, role: "TEACHER" });
    mocks.findFirst.mockResolvedValue(null);
    await expect(render(BOOKING)).rejects.toThrow("REDIRECT:/teacher/sessions");
  });

  it("prefers the ongoing session and falls back to the scheduled one", async () => {
    mocks.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: SESSION });
    await expect(render(BOOKING)).rejects.toThrow(`REDIRECT:/student/live/${SESSION}`);
    expect(mocks.findFirst.mock.calls[0][0].where.status).toBe("ONGOING");
    expect(mocks.findFirst.mock.calls[1][0].where.status).toBe("SCHEDULED");
  });

  it("falls back to /login when the token cannot be read, rather than guessing a role", async () => {
    mocks.viewer.mockResolvedValue(null);
    await expect(render(BOOKING)).rejects.toThrow("REDIRECT:/login");
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });
});
