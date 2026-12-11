import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const TEACHER = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), findTeacher: vi.fn(), findStudent: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({
  db: {
    teacherProfile: { findUnique: mocks.findTeacher },
    studentProfile: { findUnique: mocks.findStudent, findMany: vi.fn().mockResolvedValue([]) },
  },
}));
vi.mock("@repo/live-classes", () => ({
  DEMO_CLASS_COINS: 0,
  DEMO_CLASS_MINUTES: 10,
  filterCurrency: (currency?: string | null) => currency || "INR",
  resolveTeacherTimeZone: (zone?: string | null) => zone || "Asia/Kolkata",
  hasUsedDemo: vi.fn(),
  // The real pricing is covered in booking.rules.test.ts; here only the wiring.
  rateInInrPaise: async (rate: { amount: number }) => rate.amount,
  classPrice: (rate: { amount: number }, minutes: number) => Math.round((rate.amount * minutes) / 60 / 100),
}));

import { GET } from "./route";

const call = (id: string) =>
  GET(new NextRequest("http://localhost/api/students/teacher/x"), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: "student-1", role: "STUDENT" } });
  mocks.findTeacher.mockResolvedValue(null);
  mocks.findStudent.mockResolvedValue({ preferredCurrency: "INR" });
});

describe("student-web GET /api/students/teacher/[id]", () => {
  it("returns the auth error untouched for a non-student", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await call(TEACHER)).toBe(denied);
  });

  it.each(["abc", "1", "../admin"])("answers 404, not 500, for the id %j without querying", async (id) => {
    expect((await call(id)).status).toBe(404);
    expect(mocks.findTeacher).not.toHaveBeenCalled();
  });

  it("answers 404 for a teacher that does not exist", async () => {
    expect((await call(TEACHER)).status).toBe(404);
    expect(mocks.findTeacher).toHaveBeenCalledTimes(1);
  });

  it("returns a ₹212 rate as 212 coins, never 21200", async () => {
    mocks.findTeacher.mockResolvedValue({
      userId: TEACHER,
      name: "T",
      bio: null,
      status: "APPROVED",
      languages: [],
      reviews: [],
      availability: [],
      rates: [{ id: "r1", type: "HOURLY", amount: 21200, currency: "INR" }],
    });
    const body = await (await call(TEACHER)).json();
    expect(body.rates[0]).toMatchObject({ amount: 21200, coins: 212, displayAmount: 21200, displayCurrency: "INR" });
  });
});
