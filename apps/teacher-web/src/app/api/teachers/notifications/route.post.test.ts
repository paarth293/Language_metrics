import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), create: vi.fn(), count: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({ db: { notification: { create: mocks.create, count: mocks.count } } }));

import { POST } from "./route";

const post = () =>
  POST(new Request("https://www.languagemetrics.in/api/teachers/notifications", { method: "POST", body: "{}" }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: "user-1", role: "TEACHER" } });
  mocks.create.mockResolvedValue({ id: "n1" });
  mocks.count.mockResolvedValue(1);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/teachers/notifications (mock notifications)", () => {
  it("is not served in production, and writes nothing", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const res = await post();

    expect(res.status).toBe(404);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("still works outside production, for local development", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const res = await post();

    expect(res.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0]![0].data.userId).toBe("user-1");
  });
});
