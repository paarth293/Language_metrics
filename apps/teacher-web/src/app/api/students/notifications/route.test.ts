import { beforeEach, describe, expect, it, vi } from "vitest";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const NOTIFICATION = "44444444-4444-4444-8444-444444444444";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  updateMany: vi.fn(),
  createMany: vi.fn(),
  tooBig: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/rate-limit", () => ({ exceedsMaxBodySize: mocks.tooBig }));
vi.mock("@/lib/db", () => ({
  db: {
    notification: {
      findMany: mocks.findMany,
      count: mocks.count,
      updateMany: mocks.updateMany,
      createMany: mocks.createMany,
    },
  },
}));

import { GET, PUT } from "./route";

const get = (query = "") => GET(new Request(`http://localhost/api/students/notifications${query}`));
const put = (body: string) =>
  PUT(new Request("http://localhost/api/students/notifications", { method: "PUT", body }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: STUDENT, role: "STUDENT" } });
  mocks.findMany.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.tooBig.mockReturnValue(false);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/students/notifications", () => {
  it("is for students only", async () => {
    const denied = new Response(null, { status: 403 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await get()).toBe(denied);
    expect(mocks.requireAuth).toHaveBeenCalledWith(expect.anything(), "STUDENT");
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("reads only the signed-in student's notifications", async () => {
    await get();
    expect(mocks.findMany.mock.calls[0][0].where).toEqual({ userId: STUDENT });
    expect(mocks.count.mock.calls[0][0].where).toEqual({ userId: STUDENT, isRead: false });
  });

  it.each([
    ["", 50],
    ["?limit=abc", 50],
    ["?limit=0", 50],
    ["?limit=-5", 50],
    ["?limit=20", 20],
    ["?limit=500", 100],
  ])("turns %j into a page of %i, never NaN", async (query, expected) => {
    await get(query);
    expect(mocks.findMany.mock.calls[0][0].take).toBe(expected);
  });

  it("reports the true unread total, not the unread rows that fit in the page", async () => {
    mocks.findMany.mockResolvedValue([{ id: "a", isRead: false }]);
    mocks.count.mockResolvedValue(137);
    expect((await (await get()).json()).unreadCount).toBe(137);
  });

  it("does not invent notifications for a student with an empty inbox", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).notifications).toEqual([]);
    // student-web used to save a fake "Payment Received" and a fake class reminder here.
    expect(mocks.createMany).not.toHaveBeenCalled();
  });
});

describe("PUT /api/students/notifications", () => {
  it("marks one notification read, scoped to the signed-in student", async () => {
    const res = await put(JSON.stringify({ notificationId: NOTIFICATION }));
    expect(res.status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: NOTIFICATION, userId: STUDENT },
      data: { isRead: true },
    });
  });

  it.each(["{}", "null", "", "[]", "not json"])("marks everything read for the body %j", async (body) => {
    const res = await put(body);
    expect(res.status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { userId: STUDENT, isRead: false }, data: { isRead: true } });
  });

  it.each([
    ['"abc"', '{"notificationId":"abc"}'],
    ["a number", '{"notificationId":5}'],
    ["an object", '{"notificationId":{"id":1}}'],
    ["an empty string", '{"notificationId":""}'],
  ])("rejects %s with a 400 and updates nothing, rather than marking everything read or failing with a 500", async (_label, body) => {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("answers 413 for an oversized body", async () => {
    mocks.tooBig.mockReturnValue(true);
    expect((await put("{}")).status).toBe(413);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});
