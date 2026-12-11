// @vitest-environment node
/**
 * Registration and account linking against a real PostgreSQL database, so the
 * nested writes and their guards are checked by the database itself.
 *
 * Skipped unless TEST_DATABASE_URL points at a LOCAL scratch database with the
 * current schema:
 *
 *   TEST_DATABASE_URL=postgresql://user@127.0.0.1:5432/scratch npx vitest run registration.db
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
// This test writes and deletes rows: never anything but a local database.
const isLocal = !!url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname);

const google = vi.hoisted(() => ({ email: "" }));
vi.mock("@/lib/oauth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/oauth")>("@/lib/oauth")),
  exchangeGoogleCode: async () => ({ sub: `g-${google.email}`, email: google.email, name: "Owner", picture: "" }),
}));
vi.mock("@/lib/redis-session", () => ({
  revokeAllRefreshSessions: async () => {},
  storeRefreshSession: async () => {},
}));
vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access",
  signRefreshToken: async () => "refresh",
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));
vi.mock("@/lib/redis-client", () => ({ getRedisClient: () => null }));

describe.skipIf(!isLocal)("registration on a real database", () => {
  const run = randomUUID().slice(0, 8);
  const emailFor = (name: string) => `${name}-${run}@db.test`;
  const proofFor = (email: string) => ({ email, restore: async () => {} });

  let db: (typeof import("@/lib/db"))["db"];
  let AuthService: (typeof import("./auth-service"))["AuthService"];

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("DIRECT_URL", url!);
    ({ db } = await import("@/lib/db"));
    ({ AuthService } = await import("./auth-service"));
  });

  afterAll(async () => {
    const mine = { user: { email: { endsWith: `-${run}@db.test` } } };
    await db.teacherDocument.deleteMany({ where: { teacher: mine } });
    await db.studentProfile.deleteMany({ where: mine });
    await db.teacherProfile.deleteMany({ where: mine });
    await db.user.deleteMany({ where: { email: { endsWith: `-${run}@db.test` } } });
    await db.$disconnect();
    vi.unstubAllEnvs();
  });

  const student = (email: string) => ({
    name: "DB Student",
    email,
    password: "Password123!",
    dateOfBirth: "2000-01-01",
    languageToLearn: "Spanish",
    proficiencyLevel: "A1",
  });
  const teacher = (email: string) => ({
    name: "DB Teacher",
    email,
    password: "Password123!",
    language: "Spanish",
    languages: ["Spanish"],
    dateOfBirth: "1990-01-01",
    qualificationDocUrl: "private:temp/1_qual.pdf",
    idProofDocUrl: "private:temp/1_id.pdf",
    experienceType: "fresher" as const,
  });
  const find = (email: string) =>
    db.user.findUnique({
      where: { email },
      include: {
        studentProfile: true,
        teacherProfile: { include: { documents: true } },
        oauthAccounts: true,
        verificationCodes: true,
      },
    });

  it("creates exactly one user and profile from 10 simultaneous submissions", async () => {
    const email = emailFor("race");
    const results = await Promise.all(
      Array.from({ length: 10 }, () => AuthService.registerStudent(student(email), proofFor(email)))
    );

    expect(results.filter(Boolean)).toHaveLength(1);
    const user = await find(email);
    expect(user).toMatchObject({ emailVerified: true, studentProfile: { name: "DB Student" } });
    expect(user!.verificationCodes).toHaveLength(0);
  });

  it("adds a password to a Google-only account once, when ownership is proven", async () => {
    const email = emailFor("link");
    await db.user.create({
      data: { id: randomUUID(), email, role: "STUDENT", emailVerified: true },
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => AuthService.registerStudent(student(email), proofFor(email)))
    );

    expect(results.filter(Boolean)).toHaveLength(1);
    const user = await find(email);
    expect(user!.passwordHash).toMatch(/^\$2/);
    // The account had no profile; the same write created it.
    expect(user!.studentProfile?.name).toBe("DB Student");
  });

  it("creates a teacher with documents", async () => {
    const email = emailFor("teacher");
    expect(await AuthService.registerTeacher(teacher(email), proofFor(email))).not.toBeNull();
    expect((await find(email))!.teacherProfile!.documents).toHaveLength(2);
  });

  it.each([true, false])("links a teacher account and its documents together (onboarded: %s)", async (onboarded) => {
    const email = emailFor(`teacher-link-${onboarded}`);
    await db.user.create({
      data: {
        id: randomUUID(),
        email,
        role: "TEACHER",
        emailVerified: true,
        teacherProfile: {
          create: {
            name: "From Google",
            status: "PENDING",
            experienceLevel: "FRESHER",
            language: "",
            onboardingComplete: onboarded,
          },
        },
      },
    });

    expect(await AuthService.registerTeacher(teacher(email), proofFor(email))).not.toBeNull();

    const user = await find(email);
    expect(user!.passwordHash).toMatch(/^\$2/);
    expect(user!.teacherProfile!.name).toBe(onboarded ? "From Google" : "DB Teacher");
    expect(user!.teacherProfile!.documents).toHaveLength(2);
  });

  it("wipes the password and codes of a never-verified account when Google is linked", async () => {
    const email = emailFor("hijack");
    await db.user.create({
      data: {
        id: randomUUID(),
        email,
        role: "STUDENT",
        emailVerified: false,
        passwordHash: "attacker-chosen",
        studentProfile: {
          create: { name: "Squatter", languageToLearn: "Spanish", proficiencyLevel: "BEGINNER", onboardingComplete: true },
        },
        verificationCodes: { create: { codeHash: "x", expiresAt: new Date(Date.now() + 60_000) } },
      },
    });
    google.email = email;
    const { GET } = await import("@/app/api/auth/oauth/callback/google/route");

    const res = await GET(
      new NextRequest("https://www.example.org/api/auth/oauth/callback/google?code=c&state=n:student", {
        headers: { cookie: "oauth_state=n" },
      })
    );

    expect(res.status).toBe(307);
    const user = await find(email);
    expect(user).toMatchObject({ emailVerified: true, passwordHash: null });
    expect(user!.verificationCodes).toHaveLength(0);
    expect(user!.oauthAccounts).toHaveLength(1);
  });

  it("allows 5 guesses at an account verification code, even all at once", async () => {
    const email = emailFor("guess");
    const id = randomUUID();
    await db.user.create({
      data: {
        id,
        email,
        role: "STUDENT",
        emailVerified: false,
        verificationCodes: { create: { codeHash: "h1:nothing-matches", expiresAt: new Date(Date.now() + 60_000) } },
      },
    });
    const { POST } = await import("@/app/api/auth/verify-otp/route");

    const statuses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const request = new NextRequest("http://localhost/api/auth/verify-otp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, otp: "123456" }),
        });
        return (await POST(request)).status;
      })
    );

    expect(statuses.filter((s) => s === 400)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
  });
});
