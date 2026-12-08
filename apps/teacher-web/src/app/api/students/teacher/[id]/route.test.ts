import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const TEACHER = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  findTeacher: vi.fn(),
  findStudents: vi.fn(),
  hasUsedDemo: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({
  db: {
    teacherProfile: { findUnique: mocks.findTeacher },
    studentProfile: { findMany: mocks.findStudents },
  },
}));
vi.mock("@repo/live-classes", () => ({
  DEMO_CLASS_COINS: 0,
  DEMO_CLASS_MINUTES: 10,
  hasUsedDemo: mocks.hasUsedDemo,
}));

import { GET } from "./route";

const call = (id: string) =>
  GET(new NextRequest("http://localhost/api/students/teacher/x"), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: STUDENT, role: "STUDENT" } });
  mocks.findTeacher.mockResolvedValue(null);
  mocks.findStudents.mockResolvedValue([]);
  mocks.hasUsedDemo.mockResolvedValue(false);
});

describe("GET /api/students/teacher/[id]", () => {
  it("passes the auth error through for a non-student", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await call(TEACHER)).toBe(denied);
    expect(mocks.findTeacher).not.toHaveBeenCalled();
  });

  it.each(["abc", "1", "../admin"])("answers 404, not 500, for the id %j without querying", async (id) => {
    const res = await call(id);
    expect(res.status).toBe(404);
    expect(mocks.findTeacher).not.toHaveBeenCalled();
  });

  it("answers 404 for a teacher that does not exist", async () => {
    expect((await call(TEACHER)).status).toBe(404);
    expect(mocks.findTeacher).toHaveBeenCalledTimes(1);
  });

  it("answers 404 for a teacher who is not approved, so an unapproved profile is not exposed", async () => {
    mocks.findTeacher.mockResolvedValue({ userId: TEACHER, status: "PENDING", reviews: [], rates: [], availability: [] });
    expect((await call(TEACHER)).status).toBe(404);
  });
});
