/**
 * Regression tests for the guards ported from student-web into teacher-web's
 * duplicate /api/students/* routes (audit finding F-4.1).
 *
 * teacher-web serves the same student routes as student-web, but its copies
 * had none of student-web's hardening: no rate limit, no body validation, and
 * change-password never revoked sessions. These pin the ported behaviour.
 *
 * Evidence class: MOCKED — Prisma, Redis, bcrypt and auth are fakes; nothing
 * here touches a database or the network.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const USER = "11111111-1111-4111-8111-111111111111";

const state = vi.hoisted(() => ({
  limited: false,
  tooLarge: false,
  writes: [] as string[],
  revoked: [] as string[],
  revokeThrows: false,
  hashMatches: true,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: async () => ({ user: { sub: USER, role: "STUDENT" } }),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimitRedis: async () => state.limited,
  exceedsMaxBodySize: () => state.tooLarge,
}));
vi.mock("@/lib/redis-session", () => ({
  revokeAllRefreshSessions: async (id: string) => {
    if (state.revokeThrows) throw new Error("redis down");
    state.revoked.push(id);
  },
}));
vi.mock("@/lib/auth-cache", () => ({ invalidateMe: async () => {} }));
vi.mock("@/lib/student-currency", () => ({ invalidateStudentCurrency: async () => {} }));
vi.mock("bcryptjs", () => ({
  default: {
    compare: async () => state.hashMatches,
    hash: async () => "new-hash",
  },
}));
vi.mock("@/lib/db", () => {
  const write = (name: string) => async (args: unknown) => {
    state.writes.push(name);
    return { id: "row", ...(args as { data?: object }).data };
  };
  const prisma = {
    user: {
      findUnique: async () => ({ id: USER, passwordHash: "old-hash" }),
      update: write("user.update"),
    },
    complaint: { create: write("complaint.create"), findMany: async () => [] },
    deviceToken: { upsert: write("deviceToken.upsert") },
    studentProfile: { update: write("studentProfile.update") },
    booking: { count: async () => 0 },
  };
  return { prisma, db: prisma };
});

import { POST as changePassword } from "./profile/change-password/route";
import { POST as createComplaint } from "./complaints/route";
import { POST as registerDevice } from "./device-tokens/route";
import { POST as requestDeletion } from "./profile/request-deletion/route";
import { PUT as updateProfile } from "./profile/route";
import {
  validateChangePassword,
  validateComplaint,
  validateDeviceToken,
  validateProfileUpdate,
} from "@/lib/validation";

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  state.limited = false;
  state.tooLarge = false;
  state.writes = [];
  state.revoked = [];
  state.revokeThrows = false;
  state.hashMatches = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("change-password", () => {
  const url = "/api/students/profile/change-password";
  const good = { currentPassword: "old-password", newPassword: "brand-new-pass" };

  it("revokes every refresh session after a successful change", async () => {
    const res = await changePassword(req(url, "POST", good));
    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["user.update"]);
    expect(state.revoked).toEqual([USER]);
  });

  it("still reports success if session revocation fails after the hash committed", async () => {
    state.revokeThrows = true;
    const res = await changePassword(req(url, "POST", good));
    expect(res.status).toBe(200);
  });

  it("rate limits before touching the database", async () => {
    state.limited = true;
    const res = await changePassword(req(url, "POST", good));
    expect(res.status).toBe(429);
    expect(state.writes).toEqual([]);
  });

  it("rejects a non-string newPassword with 400, not a 500", async () => {
    const res = await changePassword(req(url, "POST", { currentPassword: "x", newPassword: 12345678 }));
    expect(res.status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("rejects a new password equal to the current one", async () => {
    const res = await changePassword(
      req(url, "POST", { currentPassword: "same-password", newPassword: "same-password" })
    );
    expect(res.status).toBe(400);
  });

  it("returns 401 and writes nothing when the current password is wrong", async () => {
    state.hashMatches = false;
    const res = await changePassword(req(url, "POST", good));
    expect(res.status).toBe(401);
    expect(state.writes).toEqual([]);
    expect(state.revoked).toEqual([]);
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await changePassword(req(url, "POST", "{not json"));
    expect(res.status).toBe(400);
  });
});

describe("complaints POST", () => {
  const url = "/api/students/complaints";
  const good = { category: "PAYMENT_ISSUE", subject: "Charged twice", description: "I was charged two times." };

  it("creates a ticket for valid input", async () => {
    const res = await createComplaint(req(url, "POST", good));
    expect(res.status).toBe(201);
    expect(state.writes).toEqual(["complaint.create"]);
  });

  it("rejects an oversized description before it reaches the database", async () => {
    const res = await createComplaint(req(url, "POST", { ...good, description: "x".repeat(2001) }));
    expect(res.status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("rejects an unknown category and a non-string subject", async () => {
    expect((await createComplaint(req(url, "POST", { ...good, category: "HACK" }))).status).toBe(400);
    expect((await createComplaint(req(url, "POST", { ...good, subject: { a: 1 } }))).status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("is rate limited and body-size limited", async () => {
    state.limited = true;
    expect((await createComplaint(req(url, "POST", good))).status).toBe(429);
    state.limited = false;
    state.tooLarge = true;
    expect((await createComplaint(req(url, "POST", good))).status).toBe(413);
    expect(state.writes).toEqual([]);
  });
});

describe("device-tokens POST", () => {
  const url = "/api/students/device-tokens";

  it("registers a valid token and normalises the platform", async () => {
    const res = await registerDevice(req(url, "POST", { token: "abcdefghijklmnop", platform: "IOS" }));
    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["deviceToken.upsert"]);
  });

  it("rejects short tokens, unknown platforms and oversized tokens", async () => {
    expect((await registerDevice(req(url, "POST", { token: "short", platform: "ios" }))).status).toBe(400);
    expect((await registerDevice(req(url, "POST", { token: "abcdefghijklmnop", platform: "nokia" }))).status).toBe(400);
    expect((await registerDevice(req(url, "POST", { token: "a".repeat(4097), platform: "web" }))).status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("is rate limited", async () => {
    state.limited = true;
    const res = await registerDevice(req(url, "POST", { token: "abcdefghijklmnop", platform: "ios" }));
    expect(res.status).toBe(429);
    expect(state.writes).toEqual([]);
  });
});

describe("request-deletion POST", () => {
  it("is rate limited before suspending anything", async () => {
    state.limited = true;
    const res = await requestDeletion(req("/api/students/profile/request-deletion", "POST"));
    expect(res.status).toBe(429);
    expect(state.writes).toEqual([]);
    expect(state.revoked).toEqual([]);
  });

  it("still suspends and revokes sessions when not limited", async () => {
    const res = await requestDeletion(req("/api/students/profile/request-deletion", "POST"));
    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["studentProfile.update"]);
    expect(state.revoked).toEqual([USER]);
  });
});

describe("profile PUT", () => {
  const url = "/api/students/profile";

  it("accepts a known proficiency level in any case", async () => {
    const res = await updateProfile(req(url, "PUT", { proficiencyLevel: "b2" }) as unknown as Request);
    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["studentProfile.update"]);
  });

  it("rejects a non-string proficiencyLevel instead of throwing at .toUpperCase()", async () => {
    const res = await updateProfile(req(url, "PUT", { proficiencyLevel: 5 }) as unknown as Request);
    expect(res.status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("rejects an arbitrary proficiency string and an over-long name", async () => {
    expect((await updateProfile(req(url, "PUT", { proficiencyLevel: "GODLIKE" }) as unknown as Request)).status).toBe(400);
    expect((await updateProfile(req(url, "PUT", { name: "n".repeat(101) }) as unknown as Request)).status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("rejects an unsupported currency and an empty update", async () => {
    expect((await updateProfile(req(url, "PUT", { preferredCurrency: "XXX" }) as unknown as Request)).status).toBe(400);
    expect((await updateProfile(req(url, "PUT", {}) as unknown as Request)).status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("is rate limited", async () => {
    state.limited = true;
    const res = await updateProfile(req(url, "PUT", { name: "Ada" }) as unknown as Request);
    expect(res.status).toBe(429);
  });
});

describe("ported validators match student-web's behaviour", () => {
  it("validateChangePassword bounds lengths", () => {
    expect(validateChangePassword({ currentPassword: "a", newPassword: "short" }).ok).toBe(false);
    expect(validateChangePassword({ currentPassword: "a".repeat(1025), newPassword: "long-enough-1" }).ok).toBe(false);
    expect(validateChangePassword({ currentPassword: "a", newPassword: "b".repeat(1025) }).ok).toBe(false);
    expect(validateChangePassword(null).ok).toBe(false);
  });
  it("validateComplaint trims and enforces limits", () => {
    const r = validateComplaint({ category: "OTHER", subject: "  hey  ", description: "  details  " });
    expect(r.ok && r.data.subject).toBe("hey");
    expect(validateComplaint({ category: "OTHER", subject: "ab", description: "details" }).ok).toBe(false);
  });
  it("validateDeviceToken lowercases the platform", () => {
    const r = validateDeviceToken({ token: "  abcdefghij  ", platform: "Android" });
    expect(r.ok && r.data).toEqual({ token: "abcdefghij", platform: "android" });
  });
  it("validateProfileUpdate normalises level to upper case", () => {
    const r = validateProfileUpdate({ proficiencyLevel: "c1" });
    expect(r.ok && r.data.proficiencyLevel).toBe("C1");
  });
});
