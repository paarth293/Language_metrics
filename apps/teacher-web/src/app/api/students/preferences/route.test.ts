import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  limited: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/auth-cache", () => ({ invalidateMe: vi.fn() }));
vi.mock("@/lib/student-currency", () => ({ invalidateStudentCurrency: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ exceedsMaxBodySize: () => false, rateLimitRedis: mocks.limited }));
vi.mock("@/lib/display-rates", () => ({ displayRates: { snapshot: async () => ({ base: "INR", status: "unavailable", updatedAt: null, rates: {}, attribution: null }) } }));
vi.mock("@repo/live-classes", () => ({
  getDisplayPreferences: mocks.get,
  updateDisplayPreferences: mocks.update,
  bookingErrorResponse: (e: Error) => (e.name === "ScheduleValidationError" ? { status: 400, body: { error: e.message } } : null),
}));

import { GET, PATCH } from "./route";

const url = "http://localhost/api/students/preferences";
const patch = (body: string) => PATCH(new Request(url, { method: "PATCH", body }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: "me", role: "STUDENT" } });
  mocks.limited.mockResolvedValue(false);
  mocks.get.mockResolvedValue({ role: "STUDENT" });
  mocks.update.mockResolvedValue({ role: "STUDENT" });
});

describe("/api/students/preferences", () => {
  it("requires a signed-in student for reading and writing", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await GET(new Request(url))).toBe(denied);
    expect(await patch("{}")).toBe(denied);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.requireAuth).toHaveBeenCalledWith(expect.any(Request), "STUDENT");
  });

  it("changes the signed-in student only, whatever the body claims", async () => {
    await patch(JSON.stringify({ currency: "USD", userId: "someone-else", role: "TEACHER" }));
    expect(mocks.update.mock.calls[0]!.slice(0, 2)).toEqual(["me", "STUDENT"]);
  });

  it("still answers when exchange rates are unavailable", async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    expect((await res.json()).rates.status).toBe("unavailable");
  });

  it("answers 400 for a value the service rejects", async () => {
    mocks.update.mockRejectedValue(Object.assign(new Error("currency must be one of the supported currency codes."), { name: "ScheduleValidationError" }));
    expect((await patch(JSON.stringify({ currency: "XXX" }))).status).toBe(400);
  });

  it.each(["not json", "[]", "null"])("answers 400 for the body %j", async (body) => {
    expect((await patch(body)).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("is rate limited", async () => {
    mocks.limited.mockResolvedValue(true);
    expect((await patch("{}")).status).toBe(429);
  });
});
