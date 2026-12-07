import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyAccessToken = vi.fn();
const teacherFindUnique = vi.fn();
const teacherUpdate = vi.fn();
const studentUpdate = vi.fn();
const invalidateMe = vi.fn(async () => {});

vi.mock("@/lib/tokens", () => ({ verifyAccessToken: (...args: unknown[]) => verifyAccessToken(...args) }));
vi.mock("@/lib/auth-cache", () => ({ invalidateMe: (...args: unknown[]) => invalidateMe(...args) }));
vi.mock("@/lib/db", () => ({
  db: {
    teacherProfile: {
      findUnique: (...args: unknown[]) => teacherFindUnique(...args),
      update: (...args: unknown[]) => teacherUpdate(...args),
    },
    studentProfile: { update: (...args: unknown[]) => studentUpdate(...args) },
  },
}));

import { POST } from "./route";
import { TEACHING_LANGUAGES } from "@/lib/languages";

const primary = TEACHING_LANGUAGES[0]!.code;

const teacherBody = {
  name: "Asha Rao",
  dateOfBirth: "1990-01-01",
  language: primary,
  languages: [primary],
  experienceLevel: "FRESHER",
  qualificationDocUrl: "/uploads/degree.pdf",
  idProofDocUrl: "/uploads/id.pdf",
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
  vi.clearAllMocks();
  verifyAccessToken.mockResolvedValue({ sub: "user-1", role: "TEACHER", emailVerified: true });
  teacherFindUnique.mockResolvedValue({ onboardingComplete: false });
  teacherUpdate.mockResolvedValue({});
});

describe("POST /api/auth/onboarding", () => {
  it("requires a session", async () => {
    expect((await post(teacherBody, { cookie: false })).status).toBe(401);
    expect(teacherUpdate).not.toHaveBeenCalled();
  });

  it("answers malformed JSON with 400 instead of crashing", async () => {
    expect((await post(null, { raw: "{not json" })).status).toBe(400);
  });

  it("takes the role from the token, so a student cannot submit teacher onboarding by claiming TEACHER", async () => {
    verifyAccessToken.mockResolvedValue({ sub: "user-2", role: "STUDENT", emailVerified: true });

    const res = await post({ ...teacherBody, role: "TEACHER" });

    expect(res.status).toBe(400);
    expect(teacherUpdate).not.toHaveBeenCalled();
    expect(studentUpdate).not.toHaveBeenCalled();
  });

  it("saves a teacher's onboarding for the authenticated user and refreshes the cached /me", async () => {
    const res = await post({ ...teacherBody, role: "STUDENT" });

    expect(res.status).toBe(200);
    expect(teacherUpdate).toHaveBeenCalledTimes(1);
    expect(teacherUpdate.mock.calls[0]![0].where).toEqual({ userId: "user-1" });
    expect(invalidateMe).toHaveBeenCalledWith("user-1");
  });

  it("refuses a second teacher submission so review documents are not duplicated", async () => {
    teacherFindUnique.mockResolvedValue({ onboardingComplete: true });

    const res = await post(teacherBody);

    expect(res.status).toBe(409);
    expect(teacherUpdate).not.toHaveBeenCalled();
    expect(invalidateMe).not.toHaveBeenCalled();
  });
});
