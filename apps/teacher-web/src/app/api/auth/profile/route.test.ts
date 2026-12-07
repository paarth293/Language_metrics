import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  userFindUnique: vi.fn(),
  studentUpdate: vi.fn(),
  teacherUpdate: vi.fn(),
  invalidateMe: vi.fn(),
}));

vi.mock("@/lib/tokens", () => ({ verifyAccessToken: mocks.verifyAccessToken }));
vi.mock("@/lib/auth-cache", () => ({ invalidateMe: mocks.invalidateMe }));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: mocks.userFindUnique },
    studentProfile: { update: mocks.studentUpdate },
    teacherProfile: { update: mocks.teacherUpdate },
  },
}));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }) }));

import { PATCH } from "./route";

const USER = "11111111-1111-4111-8111-111111111111";

function patch(body: unknown, { cookie = true, raw }: { cookie?: boolean; raw?: string } = {}) {
  return PATCH({
    cookies: { get: () => (cookie ? { value: "token" } : undefined) },
    json: async () => {
      if (raw !== undefined) return JSON.parse(raw);
      return body;
    },
  } as unknown as NextRequest);
}

const teacherBody = { name: "Asha Rao", role: "TEACHER", language: "Hindi", bio: "Hello", gender: "Female", experienceLevel: "EXPERIENCED" };
const studentBody = { name: "Ravi K", role: "STUDENT", languageToLearn: "French", proficiencyLevel: "b1" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.verifyAccessToken.mockResolvedValue({ sub: USER, role: "TEACHER" });
  mocks.userFindUnique.mockResolvedValue({ role: "TEACHER" });
  mocks.studentUpdate.mockResolvedValue({});
  mocks.teacherUpdate.mockResolvedValue({});
});

describe("PATCH /api/auth/profile: identity", () => {
  it("rejects a request without a session", async () => {
    expect((await patch(teacherBody, { cookie: false })).status).toBe(401);
    expect(mocks.teacherUpdate).not.toHaveBeenCalled();
  });

  it("rejects an unverifiable token", async () => {
    mocks.verifyAccessToken.mockResolvedValue(null);
    expect((await patch(teacherBody)).status).toBe(401);
  });

  it("rejects an account that no longer exists", async () => {
    mocks.userFindUnique.mockResolvedValue(null);
    expect((await patch(teacherBody)).status).toBe(401);
  });

  it("only ever writes the profile of the authenticated user", async () => {
    await patch(teacherBody);
    expect(mocks.teacherUpdate.mock.calls[0]![0].where).toEqual({ userId: USER });
  });
});

describe("PATCH /api/auth/profile: role cannot be chosen by the caller", () => {
  it("refuses a student who claims to be a teacher, and writes nothing", async () => {
    mocks.userFindUnique.mockResolvedValue({ role: "STUDENT" });
    const res = await patch(teacherBody);
    expect(res.status).toBe(403);
    expect(mocks.teacherUpdate).not.toHaveBeenCalled();
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });

  it("refuses a teacher who claims to be a student", async () => {
    const res = await patch(studentBody);
    expect(res.status).toBe(403);
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });

  it.each(["ADMIN", "admin", "SUPERUSER", 1, null])("refuses a teacher who claims role %s", async (role) => {
    const res = await patch({ ...teacherBody, role });
    expect(res.status).toBe(403);
    expect(mocks.teacherUpdate).not.toHaveBeenCalled();
  });

  it("does not let an admin account edit a profile through this endpoint", async () => {
    mocks.userFindUnique.mockResolvedValue({ role: "ADMIN" });
    const res = await patch({ name: "Root User" });
    expect(res.status).toBe(403);
    expect(mocks.teacherUpdate).not.toHaveBeenCalled();
    expect(mocks.studentUpdate).not.toHaveBeenCalled();
  });

  it("never writes a role, whatever extra fields the body carries", async () => {
    await patch({ ...teacherBody, userId: "someone-else", status: "APPROVED", isAdmin: true, onboardingComplete: true });
    const data = mocks.teacherUpdate.mock.calls[0]![0].data;
    expect(Object.keys(data).sort()).toEqual(["bio", "experienceLevel", "gender", "language", "name"]);
  });

  it("does not touch the user table", async () => {
    await patch(teacherBody);
    expect(mocks.userFindUnique).toHaveBeenCalledTimes(1);
    expect(mocks.userFindUnique.mock.calls[0]![0].select).toEqual({ role: true });
  });
});

describe("PATCH /api/auth/profile: legitimate updates still work", () => {
  it("updates a teacher", async () => {
    const res = await patch(teacherBody);
    expect(res.status).toBe(200);
    expect(mocks.teacherUpdate).toHaveBeenCalledWith({
      where: { userId: USER },
      data: { name: "Asha Rao", language: "Hindi", bio: "Hello", gender: "Female", experienceLevel: "EXPERIENCED" },
    });
    expect(mocks.invalidateMe).toHaveBeenCalledWith(USER);
  });

  it("updates a student", async () => {
    mocks.userFindUnique.mockResolvedValue({ role: "STUDENT" });
    const res = await patch(studentBody);
    expect(res.status).toBe(200);
    expect(mocks.studentUpdate).toHaveBeenCalledWith({
      where: { userId: USER },
      data: { name: "Ravi K", languageToLearn: "French", proficiencyLevel: "B1" },
    });
  });

  it("still accepts a body that omits role, as long as the account is a teacher or student", async () => {
    const { role: _role, ...withoutRole } = teacherBody;
    void _role;
    expect((await patch(withoutRole)).status).toBe(200);
  });
});

describe("PATCH /api/auth/profile: input validation", () => {
  it("answers 400 to a body that is not JSON", async () => {
    expect((await patch(null, { raw: "{not json" })).status).toBe(400);
  });

  it.each([["array", []], ["string", "x"], ["null", null]])("answers 400 to a %s body", async (_n, body) => {
    expect((await patch(body)).status).toBe(400);
  });

  it("rejects a name that is too short, too long or not a string", async () => {
    for (const name of ["a", "x".repeat(101), 42, undefined]) {
      expect((await patch({ ...teacherBody, name })).status).toBe(400);
    }
    expect(mocks.teacherUpdate).not.toHaveBeenCalled();
  });

  it("rejects an experience level outside the enum instead of failing in the database", async () => {
    expect((await patch({ ...teacherBody, experienceLevel: "GURU" })).status).toBe(400);
    expect(mocks.teacherUpdate).not.toHaveBeenCalled();
  });

  it("rejects an unsupported teaching language and an over-long bio", async () => {
    expect((await patch({ ...teacherBody, language: "Klingon" })).status).toBe(400);
    expect((await patch({ ...teacherBody, bio: "b".repeat(2001) })).status).toBe(400);
    expect((await patch({ ...teacherBody, gender: "g".repeat(51) })).status).toBe(400);
  });

  it("rejects a student with an unsupported language", async () => {
    mocks.userFindUnique.mockResolvedValue({ role: "STUDENT" });
    expect((await patch({ ...studentBody, languageToLearn: "Klingon" })).status).toBe(400);
  });

  it("returns a generic 500 and no internal detail when the write fails", async () => {
    mocks.teacherUpdate.mockRejectedValue(new Error("P2025 Record not found: secret table detail"));
    const res = await patch(teacherBody);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});
