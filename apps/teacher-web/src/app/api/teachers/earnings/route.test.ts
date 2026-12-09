import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), getEarnings: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/features/teacher/services/teacher-service", () => ({ TeacherService: { getEarnings: mocks.getEarnings } }));

import { GET } from "./route";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const get = (qs = "") => GET(new Request(`https://www.languagemetrics.in/api/teachers/earnings${qs}`));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER, role: "TEACHER" } });
  mocks.getEarnings.mockResolvedValue({ summary: {} });
});

describe("GET /api/teachers/earnings", () => {
  it("passes through an auth failure", async () => {
    const denied = new Response(null, { status: 403 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await get()).toBe(denied);
    expect(mocks.getEarnings).not.toHaveBeenCalled();
  });

  it("is always the signed-in teacher's data, with the timezone they send", async () => {
    await get("?tz=330&teacherId=22222222-2222-4222-8222-222222222222");
    expect(mocks.getEarnings).toHaveBeenCalledWith(TEACHER, 330);
  });

  it("defaults to UTC and rejects an impossible timezone", async () => {
    await get();
    expect(mocks.getEarnings).toHaveBeenCalledWith(TEACHER, 0);
    expect((await get("?tz=abc")).status).toBe(400);
    expect((await get("?tz=1441")).status).toBe(400);
  });
});
