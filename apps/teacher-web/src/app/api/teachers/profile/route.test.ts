import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), updateProfile: vi.fn(), invalidateMe: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/auth-cache", () => ({ invalidateMe: mocks.invalidateMe }));
vi.mock("@/features/teacher/services/teacher-service", () => ({
  TeacherService: { updateProfile: mocks.updateProfile, getProfileWithSettings: vi.fn() },
}));

import { PUT } from "./route";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const put = (body: unknown, raw?: string) =>
  PUT(new Request("https://www.languagemetrics.in/api/teachers/profile", { method: "PUT", body: raw ?? JSON.stringify(body) }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER, role: "TEACHER" } });
  mocks.updateProfile.mockResolvedValue({ userId: TEACHER });
});

describe("PUT /api/teachers/profile", () => {
  it("passes through an auth failure and writes nothing", async () => {
    const denied = new Response(null, { status: 403 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await put({ bio: "x" })).toBe(denied);
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("updates only the authenticated teacher, with only bio, avatarUrl and demoVideoUrl", async () => {
    const res = await put({
      bio: "Hello",
      avatarUrl: "https://lh3.googleusercontent.com/a.png",
      demoVideoUrl: "https://www.youtube.com/watch?v=x",
      userId: "someone-else",
      status: "APPROVED",
      rating: 5,
    });

    expect(res.status).toBe(200);
    expect(mocks.updateProfile).toHaveBeenCalledWith(TEACHER, {
      bio: "Hello",
      avatarUrl: "https://lh3.googleusercontent.com/a.png",
      demoVideoUrl: "https://www.youtube.com/watch?v=x",
    });
    expect(mocks.invalidateMe).toHaveBeenCalledWith(TEACHER);
  });

  it("lets a teacher clear a field with an empty string, as the profile page does", async () => {
    expect((await put({ bio: "", avatarUrl: "", demoVideoUrl: "" })).status).toBe(200);
    expect(mocks.updateProfile).toHaveBeenCalledWith(TEACHER, { bio: "", avatarUrl: "", demoVideoUrl: "" });
  });

  it("accepts a local upload path", async () => {
    expect((await put({ avatarUrl: "/uploads/avatars/1796_x.png" })).status).toBe(200);
  });

  it.each([
    ["a javascript: URL", "javascript:alert(1)"],
    ["a data: URL", "data:text/html;base64,PHNjcmlwdD4="],
    ["plain http", "http://example.com/a.png"],
    ["a protocol-relative URL", "//evil.example.com/a.png"],
    ["embedded credentials", "https://user:pw@example.com/a.png"],
    ["traversal in a local path", "/uploads/../../etc/passwd"],
    ["a non-URL", "not a url"],
    ["an over-long URL", "https://example.com/" + "a".repeat(2100)],
  ])("rejects %s for avatarUrl and for demoVideoUrl", async (_n, value) => {
    expect((await put({ avatarUrl: value })).status).toBe(400);
    expect((await put({ demoVideoUrl: value })).status).toBe(400);
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });

  it("rejects a bio that is too long or not text", async () => {
    expect((await put({ bio: "b".repeat(2001) })).status).toBe(400);
    expect((await put({ bio: { $set: "x" } })).status).toBe(400);
    expect((await put({ bio: 5 })).status).toBe(400);
  });

  it("answers 400, not 500, to a body that is not JSON", async () => {
    expect((await put(null, "{not json")).status).toBe(400);
  });

  it("answers 400 when nothing updatable was sent", async () => {
    expect((await put({ userId: "someone-else" })).status).toBe(400);
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });
});
