// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callback } from "./callback/google/route";

// Pre-registration hijacking: someone registers a victim's address with their
// own password and never verifies it; later the victim uses "Sign in with
// Google". The attacker's password and sessions must not survive the link.
const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  updateUser: vi.fn(),
  revokeAll: vi.fn(),
  storeSession: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    oAuthAccount: { findUnique: async () => null },
    user: { findUnique: mocks.findUser, update: mocks.updateUser },
    studentProfile: { update: async () => ({}) },
  },
}));
vi.mock("@/lib/redis-session", () => ({
  revokeAllRefreshSessions: mocks.revokeAll,
  storeRefreshSession: mocks.storeSession,
}));
vi.mock("@/lib/tokens", () => ({
  signAccessToken: async () => "access",
  signRefreshToken: async () => "refresh",
  accessCookieOptions: { path: "/" },
  refreshCookieOptions: { path: "/" },
}));
vi.mock("@/lib/oauth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/oauth")>("@/lib/oauth")),
  exchangeGoogleCode: async () => ({ sub: "g-1", email: "Victim@Example.com", name: "Victim", picture: "" }),
}));

const signInWithGoogle = () =>
  callback(
    new NextRequest("https://www.example.org/api/auth/oauth/callback/google?code=c&state=n:student", {
      headers: { cookie: "oauth_state=n" },
    })
  );

const account = (emailVerified: boolean) => ({
  id: "user-1",
  role: "STUDENT",
  emailVerified,
  studentProfile: { onboardingComplete: true },
  teacherProfile: null,
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("linking Google to an existing account", () => {
  it("looks the account up by the lower-cased address", async () => {
    mocks.findUser.mockResolvedValue(account(true));
    await signInWithGoogle();
    expect(mocks.findUser).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "victim@example.com" } }));
  });

  it("discards the password, reset codes and sessions of a never-verified account", async () => {
    mocks.findUser.mockResolvedValue(account(false));

    const res = await signInWithGoogle();

    expect(res.status).toBe(307);
    expect(mocks.revokeAll).toHaveBeenCalledWith("user-1");
    // One write, so linking and wiping happen together or not at all.
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.updateUser.mock.calls[0]![0].data).toMatchObject({
      emailVerified: true,
      passwordHash: null,
      passwordResetToken: null,
      emailVerificationToken: null,
      verificationCodes: { deleteMany: {} },
      oauthAccounts: { create: { provider: "google", providerAccountId: "g-1" } },
    });
    // The old sessions go before the owner's new one is stored.
    expect(mocks.revokeAll.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.storeSession.mock.invocationCallOrder[0]!
    );
  });

  it("keeps the password of a verified account", async () => {
    mocks.findUser.mockResolvedValue(account(true));

    await signInWithGoogle();

    expect(mocks.revokeAll).not.toHaveBeenCalled();
    expect(mocks.updateUser.mock.calls[0]![0].data).not.toHaveProperty("passwordHash");
  });

  it("links nothing if the old sessions cannot be ended", async () => {
    mocks.findUser.mockResolvedValue(account(false));
    mocks.revokeAll.mockRejectedValue(new Error("Redis is down"));

    await expect(signInWithGoogle()).rejects.toThrow("Redis is down");

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.storeSession).not.toHaveBeenCalled();
  });
});
