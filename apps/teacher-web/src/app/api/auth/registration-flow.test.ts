// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetInMemoryLimits } from "@/lib/auth-limits";
import { POST as sendCode } from "./send-registration-otp/route";
import { POST as verifyCode } from "./verify-registration-otp/route";
import { POST as registerStudent } from "./register/student/route";
import { POST as registerTeacher } from "./register/teacher/route";

// The whole registration flow through the real routes, limits and proof store.
// Only the database, email and session store are stand-ins.

type FakeUser = {
  id: string;
  email: string;
  role: string;
  passwordHash: string | null;
  emailVerified: boolean;
  studentProfile?: { name: string; onboardingComplete?: boolean };
  teacherProfile?: { name: string; onboardingComplete?: boolean };
};

const state = vi.hoisted(() => ({
  users: new Map<string, unknown>(),
  codes: new Map<string, string>(),
  emailWorks: true,
  sessionWorks: true,
  databaseFailures: 0,
}));

vi.mock("@/lib/db", () => {
  const users = state.users as Map<string, FakeUser>;
  // Prisma nested writes arrive as { create } or { upsert: { create } }.
  const profile = (input: { create?: { name: string }; upsert?: { create: { name: string } } } | undefined) =>
    input?.create ?? input?.upsert?.create;
  return {
    db: {
      user: {
        findUnique: async ({ where }: { where: { email: string } }) => users.get(where.email) ?? null,
        create: async ({ data }: { data: Record<string, never> & FakeUser }) => {
          if (state.databaseFailures > 0) {
            state.databaseFailures -= 1;
            throw new Error("Connection reset by the database");
          }
          if (users.has(data.email)) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
          const user: FakeUser = {
            ...data,
            studentProfile: profile(data.studentProfile as never),
            teacherProfile: profile(data.teacherProfile as never),
          };
          users.set(data.email, user);
          return user;
        },
        update: async ({ where, data }: { where: { id: string; passwordHash?: null }; data: Partial<FakeUser> }) => {
          const user = [...users.values()].find((u) => u.id === where.id);
          if (!user || (where.passwordHash === null && user.passwordHash)) {
            throw Object.assign(new Error("Record not found"), { code: "P2025" });
          }
          Object.assign(user, { passwordHash: data.passwordHash, emailVerified: data.emailVerified });
          user.studentProfile = profile(data.studentProfile as never) ?? user.studentProfile;
          user.teacherProfile = profile(data.teacherProfile as never) ?? user.teacherProfile;
          return user;
        },
      },
      adminUser: { findUnique: async () => null },
    },
  };
});
vi.mock("bcryptjs", () => ({
  default: { hash: async (value: string) => `hashed:${value}`, compare: async () => false },
}));
vi.mock("@/lib/redis-client", () => ({ getRedisClient: () => null }));
vi.mock("@/lib/email", () => ({
  sendVerificationOTP: async (email: string, otp: string) => {
    if (!state.emailWorks) return false;
    state.codes.set(email, otp);
    return true;
  },
}));
vi.mock("@/lib/dev-console", () => ({ printForDevelopment: () => {} }));
vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access",
  signRefreshToken: async () => "refresh",
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));
vi.mock("@/lib/redis-session", () => ({
  storeRefreshSession: async () => {
    if (!state.sessionWorks) throw new Error("Redis is down");
  },
}));

const users = state.users as Map<string, FakeUser>;
const COLLEGE_IP = "203.0.113.7";

function post(path: string, body: unknown, ip = COLLEGE_IP) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

const student = (email: string, extra: Record<string, unknown> = {}) => ({
  name: "Test Student",
  email,
  password: "Password123!",
  dateOfBirth: "2000-01-01",
  languageToLearn: "Spanish",
  ...extra,
});

const teacher = (email: string, extra: Record<string, unknown> = {}) => ({
  name: "Test Teacher",
  email,
  password: "Password123!",
  language: "Spanish",
  languages: ["Spanish"],
  dateOfBirth: "1990-01-01",
  qualificationDocUrl: "private:temp/1700000000000_qual.pdf",
  idProofDocUrl: "private:temp/1700000000000_id.pdf",
  experienceType: "fresher",
  ...extra,
});

let counter = 0;
const newEmail = () => `person${++counter}@college.test`;

const send = (email: string, ip?: string) => sendCode(post("/api/auth/send-registration-otp", { email }, ip));
const verify = (email: string, otp: string, ip?: string) =>
  verifyCode(post("/api/auth/verify-registration-otp", { email, otp }, ip));
const register = (body: unknown) => registerStudent(post("/api/auth/register/student", body));

/** Send a code, enter it, return the proof token. */
async function verifiedToken(email: string): Promise<string> {
  expect((await send(email)).status).toBe(200);
  const res = await verify(email, state.codes.get(email)!);
  expect(res.status).toBe(200);
  return (await res.json()).verificationToken;
}

const wrongCode = (email: string) => (state.codes.get(email) === "111111" ? "222222" : "111111");

/** An account made by "Sign in with Google": verified, no password. */
function googleOnlyAccount(email: string, role: "STUDENT" | "TEACHER") {
  const profile = { name: "Real Owner", onboardingComplete: true };
  users.set(email, {
    id: `google-${email}`,
    email,
    role,
    passwordHash: null,
    emailVerified: true,
    ...(role === "STUDENT" ? { studentProfile: profile } : { teacherProfile: profile }),
  });
}

beforeEach(() => {
  users.clear();
  state.codes.clear();
  state.emailWorks = true;
  state.sessionWorks = true;
  state.databaseFailures = 0;
  resetInMemoryLimits();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("account takeover (a password added to someone else's Google account)", () => {
  it.each([
    ["student", "STUDENT", registerStudent, student],
    ["teacher", "TEACHER", registerTeacher, teacher],
  ] as const)("is refused for a %s without proof of the email", async (kind, role, handler, body) => {
    const email = newEmail();
    googleOnlyAccount(email, role);

    for (const verificationToken of [undefined, "a".repeat(43)]) {
      const res = await handler(post(`/api/auth/register/${kind}`, body(email, { verificationToken })));
      expect(res.status).toBe(409);
      expect(res.cookies.get("lm_teacher_access_token")).toBeUndefined();
    }
    expect(users.get(email)!.passwordHash).toBeNull();
  });

  it("is refused even with a valid token for the attacker's own address", async () => {
    const victim = newEmail();
    googleOnlyAccount(victim, "STUDENT");
    const attackerToken = await verifiedToken(newEmail());

    const res = await register(student(victim, { verificationToken: attackerToken }));

    expect(res.status).toBe(409);
    expect(users.get(victim)!.passwordHash).toBeNull();
  });

  it("cannot even obtain a code for an address that already has an account", async () => {
    const email = newEmail();
    googleOnlyAccount(email, "STUDENT");
    expect((await send(email)).status).toBe(409);
    expect(state.codes.has(email)).toBe(false);
  });
});

describe("the one-time proof token", () => {
  it("is required: no account is created without it", async () => {
    const email = newEmail();
    const res = await register(student(email));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("EMAIL_VERIFICATION_REQUIRED");
    expect(users.has(email)).toBe(false);
  });

  it("creates a verified account and signs the user in", async () => {
    const email = newEmail();
    const res = await register(student(email, { verificationToken: await verifiedToken(email) }));

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ sessionCreated: true, requiresVerification: false });
    expect(res.cookies.get("lm_teacher_access_token")?.value).toBe("access");
    expect(users.get(email)).toMatchObject({ emailVerified: true, passwordHash: "hashed:Password123!" });
  });

  it("works for teachers too", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    const res = await registerTeacher(post("/api/auth/register/teacher", teacher(email, { verificationToken })));
    expect(res.status).toBe(201);
    expect(users.get(email)!.role).toBe("TEACHER");
  });

  it("cannot be replayed", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    expect((await register(student(email, { verificationToken }))).status).toBe(201);

    users.delete(email); // even if the account later disappears
    expect((await register(student(email, { verificationToken }))).status).toBe(403);
  });

  it("cannot be used for a different email address", async () => {
    const email = newEmail();
    const other = newEmail();
    const verificationToken = await verifiedToken(email);

    expect((await register(student(other, { verificationToken }))).status).toBe(403);
    expect(users.has(other)).toBe(false);
    // The rightful address can still use it.
    expect((await register(student(email, { verificationToken }))).status).toBe(201);
  });

  it("creates exactly one account when submitted several times at once", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => register(student(email, { verificationToken })))
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [201, 403, 409].includes(r.status))).toBe(true);
  });

  it("expires", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    vi.useFakeTimers({ now: Date.now() + 31 * 60_000, toFake: ["Date"] });
    try {
      expect((await register(student(email, { verificationToken }))).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is handed out once even if the right code is submitted in parallel", async () => {
    const email = newEmail();
    await send(email);
    const code = state.codes.get(email)!;

    const results = await Promise.all(Array.from({ length: 4 }, () => verify(email, code)));

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });
});

describe("code guessing", () => {
  it("destroys the code after 5 wrong guesses", async () => {
    const email = newEmail();
    await send(email);

    for (let i = 0; i < 5; i++) expect((await verify(email, wrongCode(email))).status).toBe(400);

    expect((await verify(email, state.codes.get(email)!)).status).toBe(429);
    expect((await verify(email, state.codes.get(email)!)).status).toBe(400);
  });

  it("allows no more than 5 guesses when they arrive at once", async () => {
    const email = newEmail();
    await send(email);

    const results = await Promise.all(Array.from({ length: 30 }, () => verify(email, wrongCode(email))));
    const compared = await Promise.all(results.map(async (r) => (await r.json()).message === "Incorrect code."));

    expect(compared.filter(Boolean)).toHaveLength(5);
  });
});

describe("code sending", () => {
  it("allows one code per minute per address", async () => {
    const email = newEmail();
    expect((await send(email)).status).toBe(200);
    const again = await send(email);
    expect(again.status).toBe(429);
    expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("sends one email for parallel requests", async () => {
    const email = newEmail();
    const results = await Promise.all(Array.from({ length: 10 }, () => send(email)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("reports a failed delivery and does not start the cooldown", async () => {
    const email = newEmail();
    state.emailWorks = false;
    const failed = await send(email);
    expect(failed.status).toBe(503);
    expect((await failed.json()).code).toBe("EMAIL_DELIVERY_FAILED");

    state.emailWorks = true;
    expect((await send(email)).status).toBe(200);
  });

  it("stops at the overall quota so the email provider is not overrun", async () => {
    vi.stubEnv("RATE_LIMIT_OTP_SEND_GLOBAL_PER_HOUR", "3");
    try {
      for (let i = 0; i < 3; i++) expect((await send(newEmail())).status).toBe(200);
      const over = await send(newEmail());
      expect(over.status).toBe(503);
      expect((await over.json()).code).toBe("EMAIL_CAPACITY_REACHED");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("limits one network that sends too many", async () => {
    vi.stubEnv("RATE_LIMIT_OTP_SEND_IP_PER_10_MINUTES", "2");
    try {
      expect((await send(newEmail())).status).toBe(200);
      expect((await send(newEmail())).status).toBe(200);
      expect((await send(newEmail())).status).toBe(429);
      expect((await send(newEmail(), "198.51.100.9")).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("a college behind one public address", () => {
  it("registers 200 students who all start at once", async () => {
    const emails = Array.from({ length: 200 }, newEmail);

    const statuses = await Promise.all(
      emails.map(async (email) => {
        const sent = await send(email);
        if (sent.status !== 200) return `send ${sent.status}`;
        const verified = await verify(email, state.codes.get(email)!);
        if (verified.status !== 200) return `verify ${verified.status}`;
        const { verificationToken } = await verified.json();
        const created = await register(student(email, { verificationToken }));
        return `register ${created.status}`;
      })
    );

    expect(new Set(statuses)).toEqual(new Set(["register 201"]));
    expect(users.size).toBe(200);
  });

});

describe("the per-address registration limit", () => {
  it("cannot be used up by someone who has not verified the address", async () => {
    const email = newEmail();
    for (let i = 0; i < 10; i++) {
      expect((await register(student(email, { verificationToken: "a".repeat(43) }))).status).toBe(403);
    }

    const res = await register(student(email, { verificationToken: await verifiedToken(email) }));

    expect(res.status).toBe(201);
  });

  it("still limits repeated attempts by someone holding a valid token", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    state.databaseFailures = 5; // each failed save gives the token back

    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await register(student(email, { verificationToken }))).status);

    expect(statuses).toEqual([500, 500, 500, 500, 500, 429]);
  });

  it("does not use up the token when it refuses a request", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    vi.stubEnv("RATE_LIMIT_REGISTER_EMAIL_PER_HOUR", "1");
    try {
      state.databaseFailures = 1;
      expect((await register(student(email, { verificationToken }))).status).toBe(500);
      expect((await register(student(email, { verificationToken }))).status).toBe(429);

      resetInMemoryLimits(); // as if the hour had passed
      expect((await register(student(email, { verificationToken }))).status).toBe(201);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("saving the account and starting the session", () => {
  it("reports success when the account is saved but the session fails", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    state.sessionWorks = false;

    const res = await register(student(email, { verificationToken }));

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      sessionCreated: false,
      message: "Your account has been created. Please log in to continue.",
    });
    expect(users.has(email)).toBe(true);
  });

  it("lets the user retry with the same token after a database failure", async () => {
    const email = newEmail();
    const verificationToken = await verifiedToken(email);
    state.databaseFailures = 1;

    expect((await register(student(email, { verificationToken }))).status).toBe(500);
    expect(users.has(email)).toBe(false);

    expect((await register(student(email, { verificationToken }))).status).toBe(201);
    expect(users.size).toBe(1);
  });
});
