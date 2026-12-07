import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyAccessToken = vi.fn();
const updateMany = vi.fn();
const profileFindUnique = vi.fn();
const createMany = vi.fn();
const studentUpdate = vi.fn();
const invalidateMe = vi.fn(async () => {});

vi.mock("@/lib/tokens", () => ({ verifyAccessToken: (...args: unknown[]) => verifyAccessToken(...args) }));
vi.mock("@/lib/auth-cache", () => ({ invalidateMe: (...args: unknown[]) => invalidateMe(...args) }));
vi.mock("@/lib/db", () => {
  const tx = {
    teacherProfile: {
      updateMany: (...args: unknown[]) => updateMany(...args),
      findUnique: (...args: unknown[]) => profileFindUnique(...args),
    },
    teacherDocument: { createMany: (...args: unknown[]) => createMany(...args) },
  };
  return {
    db: {
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
      studentProfile: { update: (...args: unknown[]) => studentUpdate(...args) },
    },
  };
});
vi.mock("@/lib/uploaded-file-url", async () => {
  const actual = await vi.importActual<typeof import("@/lib/uploaded-file-url")>("@/lib/uploaded-file-url");
  // Pin the environment so the test does not depend on the developer's .env.
  return {
    isUploadedFileUrl: (value: unknown) =>
      actual.isUploadedFileUrl(value, { SUPABASE_URL: "https://abcdefgh.supabase.co", STORAGE_BUCKET: "lm-uploads" }),
  };
});

import { POST } from "./route";
import { TEACHING_LANGUAGES } from "@/lib/languages";

const primary = TEACHING_LANGUAGES[0]!.code;
const file = (n: string) => `/uploads/temp/1796648076930_${n}.pdf`;

const teacherBody = {
  name: "Asha Rao",
  dateOfBirth: "1990-01-01",
  language: primary,
  languages: [primary],
  experienceLevel: "FRESHER",
  qualificationDocUrl: file("degree"),
  idProofDocUrl: file("id"),
};

function post(body: unknown, { cookie = true, raw }: { cookie?: boolean; raw?: string } = {}) {
  return POST(
    new NextRequest("http://localhost/api/auth/onboarding", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie: "lm_teacher_access_token=tok" } : {}) },
      body: raw ?? JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  verifyAccessToken.mockResolvedValue({ sub: "user-1", role: "TEACHER", emailVerified: true });
  updateMany.mockResolvedValue({ count: 1 });
  createMany.mockResolvedValue({ count: 2 });
  invalidateMe.mockResolvedValue(undefined);
});

describe("POST /api/auth/onboarding", () => {
  it("requires a session", async () => {
    expect((await post(teacherBody, { cookie: false })).status).toBe(401);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("answers malformed JSON, and a JSON value that is not an object, with 400", async () => {
    expect((await post(null, { raw: "{not json" })).status).toBe(400);
    expect((await post(null, { raw: "null" })).status).toBe(400);
    expect((await post(null, { raw: "[1]" })).status).toBe(400);
  });

  it("takes the role from the token, so a student cannot submit teacher onboarding by claiming TEACHER", async () => {
    verifyAccessToken.mockResolvedValue({ sub: "user-2", role: "STUDENT", emailVerified: true });

    const res = await post({ ...teacherBody, role: "TEACHER" });

    expect(res.status).toBe(400);
    expect(updateMany).not.toHaveBeenCalled();
    expect(studentUpdate).not.toHaveBeenCalled();
  });

  it("saves a teacher's onboarding for the authenticated user and refreshes the cached /me", async () => {
    const res = await post({ ...teacherBody, role: "STUDENT", teacherId: "someone-else", userId: "someone-else" });

    expect(res.status).toBe(200);
    expect(updateMany.mock.calls[0]![0].where).toEqual({ userId: "user-1", onboardingComplete: false });
    expect(createMany.mock.calls[0]![0].data.every((d: { teacherId: string }) => d.teacherId === "user-1")).toBe(true);
    expect(invalidateMe).toHaveBeenCalledWith("user-1");
  });

  it("records the review documents with the uploaded URLs, PENDING", async () => {
    await post(teacherBody);

    expect(createMany.mock.calls[0]![0].data).toEqual([
      { type: "EDUCATION", url: file("degree"), status: "PENDING", teacherId: "user-1" },
      { type: "ID_PROOF", url: file("id"), status: "PENDING", teacherId: "user-1" },
    ]);
  });

  it("claims the profile only while it is unfinished, so two simultaneous submissions cannot both add documents", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    profileFindUnique.mockResolvedValue({ userId: "user-1" });

    const res = await post(teacherBody);

    expect(res.status).toBe(409);
    expect(createMany).not.toHaveBeenCalled();
    expect(invalidateMe).not.toHaveBeenCalled();
  });

  it("answers 404 when the teacher profile does not exist", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    profileFindUnique.mockResolvedValue(null);

    expect((await post(teacherBody)).status).toBe(404);
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/onboarding: document URLs", () => {
  const supabaseUrl = `https://abcdefgh.supabase.co/storage/v1/object/public/lm-uploads/temp/1796648076930_x.pdf`;

  it("accepts the Supabase public URL our own upload endpoint returns", async () => {
    const res = await post({ ...teacherBody, qualificationDocUrl: supabaseUrl, idProofDocUrl: supabaseUrl });
    expect(res.status).toBe(200);
  });

  it.each([
    ["an external site", "https://evil.example.com/steal.pdf"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a traversal path", "/uploads/temp/../../secret"],
    ["the bare /uploads/ prefix", "/uploads/"],
    ["a path elsewhere on our host", "/api/auth/me"],
    ["a non-string", 42],
  ])("rejects %s as the qualification document, and stores nothing", async (_n, url) => {
    const res = await post({ ...teacherBody, qualificationDocUrl: url });
    expect(res.status).toBe(400);
    expect(updateMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("rejects an external ID proof URL", async () => {
    expect((await post({ ...teacherBody, idProofDocUrl: "https://evil.example.com/id.pdf" })).status).toBe(400);
  });

  it("requires a valid experience document for an experienced teacher, and rejects an external one", async () => {
    expect((await post({ ...teacherBody, experienceLevel: "EXPERIENCED" })).status).toBe(400);
    expect(
      (await post({ ...teacherBody, experienceLevel: "EXPERIENCED", experienceDocUrl: "https://evil.example.com/x.pdf" })).status
    ).toBe(400);
    expect(
      (await post({ ...teacherBody, experienceLevel: "EXPERIENCED", experienceDocUrl: file("exp") })).status
    ).toBe(200);
  });

  it("rejects a bad optional experience document even for a fresher, rather than storing it", async () => {
    const res = await post({ ...teacherBody, experienceDocUrl: "https://evil.example.com/x.pdf" });
    expect(res.status).toBe(400);
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/onboarding: field limits", () => {
  it("bounds name, bio and gender and checks the shape of the language list", async () => {
    for (const patch of [
      { name: "x".repeat(101) },
      { bio: "b".repeat(2001) },
      { bio: 5 },
      { gender: "g".repeat(51) },
      { languages: [primary, 5] },
      { languages: [] },
      { experienceLevel: "GURU" },
    ]) {
      expect((await post({ ...teacherBody, ...patch })).status).toBe(400);
    }
    expect(updateMany).not.toHaveBeenCalled();
  });
});
