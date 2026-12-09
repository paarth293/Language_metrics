import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), report: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@repo/live-classes", async () => {
  // The real query parser, a stubbed report: only the database edge is faked.
  const actual = await vi.importActual<typeof import("@repo/live-classes")>("@repo/live-classes");
  return { parseEarningsQuery: actual.parseEarningsQuery, getTeacherEarningsReport: mocks.report };
});

import { GET } from "./route";

const TEACHER_A = "11111111-1111-4111-8111-111111111111";
const TEACHER_B = "22222222-2222-4222-8222-222222222222";
const get = (qs = "") => GET(new Request(`https://www.languagemetrics.in/api/teachers/earnings/history${qs}`));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER_A, role: "TEACHER" } });
  mocks.report.mockResolvedValue({ history: { rows: [] } });
});

describe("GET /api/teachers/earnings/history", () => {
  it("passes through an auth failure without touching the database", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await get()).toBe(denied);
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("requires the teacher role", async () => {
    await get();
    expect(mocks.requireAuth).toHaveBeenCalledWith(expect.any(Request), "TEACHER");
  });

  it("reads only the signed-in teacher's ledger", async () => {
    await get("?range=month&view=completed");
    expect(mocks.report).toHaveBeenCalledTimes(1);
    expect(mocks.report.mock.calls[0]![0]).toBe(TEACHER_A);
  });

  it("teacher A cannot read teacher B by naming them: the id in the URL is ignored", async () => {
    await get(`?teacherId=${TEACHER_B}&userId=${TEACHER_B}&sub=${TEACHER_B}`);
    expect(mocks.report.mock.calls[0]![0]).toBe(TEACHER_A);
    expect(JSON.stringify(mocks.report.mock.calls[0]![1])).not.toContain(TEACHER_B);
  });

  it("passes the filters through, parsed", async () => {
    await get("?range=week&view=pending&tz=330&limit=10");
    expect(mocks.report.mock.calls[0]![1]).toMatchObject({ range: "week", view: "pending", tzOffsetMinutes: 330, limit: 10 });
  });

  it("rejects malformed filters with 400 and never queries", async () => {
    for (const qs of ["?range=forever", "?view=all-the-money", "?tz=99999", "?limit=0", "?range=custom", "?before=x&beforeId=y"]) {
      const res = await get(qs);
      expect(res.status, qs).toBe(400);
    }
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("returns 500 without leaking the error", async () => {
    mocks.report.mockRejectedValue(new Error("password=hunter2 connection refused"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("hunter2");
  });
});
