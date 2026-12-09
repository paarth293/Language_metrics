import { beforeEach, describe, expect, it, vi } from "vitest";

const STUDENT = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  findProfile: vi.fn(),
  findBookings: vi.fn(),
  getCoinBalance: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
// `coinTransaction` is deliberately absent: the route must read the balance from
// the coin account, and would fail here if it summed the ledger again.
vi.mock("@/lib/db", () => ({
  db: { studentProfile: { findUnique: mocks.findProfile }, booking: { findMany: mocks.findBookings } },
}));
vi.mock("@repo/database", () => ({ getCoinBalance: mocks.getCoinBalance }));
vi.mock("@repo/live-classes", () => ({
  currentOrNextSession: vi.fn(() => null),
  getJoinWindow: vi.fn(),
}));

import { GET } from "./route";

const call = () => GET(new Request("http://localhost/api/students/dashboard"));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: STUDENT, role: "STUDENT" } });
  mocks.findProfile.mockResolvedValue({ name: "Asha", languageToLearn: "Japanese", proficiencyLevel: "N5", avatarUrl: null });
  mocks.findBookings.mockResolvedValue([]);
  mocks.getCoinBalance.mockResolvedValue({ balance: 320, heldBalance: 80, totalBalance: 400 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/students/dashboard", () => {
  it("is for students only, and passes the auth error through for anyone else", async () => {
    const denied = new Response(JSON.stringify({ code: "INSUFFICIENT_ROLE" }), { status: 403 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await call()).toBe(denied);
    expect(mocks.requireAuth).toHaveBeenCalledWith(expect.anything(), "STUDENT");
    expect(mocks.findProfile).not.toHaveBeenCalled();
  });

  it("scopes every query to the signed-in student", async () => {
    await call();
    expect(mocks.findProfile.mock.calls[0][0].where).toEqual({ userId: STUDENT });
    expect(mocks.findBookings.mock.calls[0][0].where).toEqual({ studentId: STUDENT });
    expect(mocks.getCoinBalance).toHaveBeenCalledWith(STUDENT);
  });

  it("loads only the relations and session columns the response uses", async () => {
    await call();
    const { include } = mocks.findBookings.mock.calls[0][0];
    // Prisma runs each include as its own query on a one-connection pool, so an
    // unused relation (the review) is a wasted round trip on every page load.
    expect(Object.keys(include).sort()).toEqual(["sessions", "teacher"]);
    expect(Object.keys(include.sessions.select).sort()).toEqual(["actualEnd", "id", "scheduledEnd", "scheduledStart", "status"]);
  });

  it("reports the spendable balance from the coin account, not a sum of the ledger", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stats.coinBalance).toBe(320);
    expect(body.profile.name).toBe("Asha");
  });

  it("still renders for a student who has no profile yet", async () => {
    mocks.findProfile.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).profile.name).toBe("Student");
  });

  it.each([
    ["the profile query", () => mocks.findProfile.mockRejectedValue(new Error("db down"))],
    ["the bookings query", () => mocks.findBookings.mockRejectedValue(new Error("db down"))],
    ["the balance read", () => mocks.getCoinBalance.mockRejectedValue(new Error("db down"))],
  ])("answers 503 when %s fails, never a 200 that looks like an empty dashboard", async (_label, fail) => {
    fail();
    const res = await call();
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("3");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.stats).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("db down");
  });
});
