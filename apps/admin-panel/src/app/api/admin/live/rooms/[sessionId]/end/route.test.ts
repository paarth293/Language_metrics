import { beforeEach, describe, expect, it, vi } from "vitest";

const requireApiAdmin = vi.fn();
const findUnique = vi.fn();
const forceEndClass = vi.fn();

vi.mock("@/lib/api-auth", () => ({ requireApiAdmin: (...a: unknown[]) => requireApiAdmin(...a) }));
vi.mock("@repo/database", () => ({ db: { classSession: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));
vi.mock("@repo/live-classes", () => ({ forceEndClass: (...a: unknown[]) => forceEndClass(...a) }));

import { POST } from "./route";

const ID = "4b0a7c5e-3b1d-4f60-9a0e-2d8f1c6e7a11";
const call = (id: string, body?: unknown) =>
  POST(new Request(`http://localhost/api/admin/live/rooms/${id}/end`, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }), {
    params: Promise.resolve({ sessionId: id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  requireApiAdmin.mockResolvedValue({ ok: true, admin: { id: "admin-1" } });
});

describe("POST /api/admin/live/rooms/[sessionId]/end", () => {
  it("refuses an unauthenticated or unauthorised caller before touching anything", async () => {
    requireApiAdmin.mockResolvedValue({ ok: false, response: new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }) });

    expect((await call(ID)).status).toBe(401);
    expect(findUnique).not.toHaveBeenCalled();
    expect(forceEndClass).not.toHaveBeenCalled();
  });

  it("requires the classes:manage permission", async () => {
    findUnique.mockResolvedValue({ id: ID });
    await call(ID);
    expect(requireApiAdmin).toHaveBeenCalledWith(expect.any(Request), "classes:manage");
  });

  it("answers 400 for an id that is not a UUID, without a database lookup or any side effect", async () => {
    const res = await call("not-a-uuid");

    expect(res.status).toBe(400);
    expect(findUnique).not.toHaveBeenCalled();
    expect(forceEndClass).not.toHaveBeenCalled();
  });

  it("answers 404 for a class that does not exist, and never stops a room or settles coins", async () => {
    findUnique.mockResolvedValue(null);

    const res = await call(ID);

    expect(res.status).toBe(404);
    expect(forceEndClass).not.toHaveBeenCalled();
  });

  it("ends an existing class once, recording who did it and why", async () => {
    findUnique.mockResolvedValue({ id: ID });
    forceEndClass.mockResolvedValue(undefined);

    const res = await call(ID, { reason: "  abuse report  " });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ended: true, sessionId: ID, reason: "abuse report" });
    expect(forceEndClass).toHaveBeenCalledTimes(1);
    expect(forceEndClass).toHaveBeenCalledWith(ID, "admin-1", "abuse report");
  });

  it("uses a default reason when the body is missing, and still ends the class", async () => {
    findUnique.mockResolvedValue({ id: ID });

    expect((await call(ID)).status).toBe(200);
    expect(forceEndClass).toHaveBeenCalledWith(ID, "admin-1", "Ended by admin");
  });

  it("reports a real failure of the shutdown as 500", async () => {
    findUnique.mockResolvedValue({ id: ID });
    forceEndClass.mockRejectedValue(new Error("LiveKit is not configured"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await call(ID)).status).toBe(500);
  });
});
