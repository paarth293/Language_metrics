import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { readSession, findUnique } = vi.hoisted(() => ({ readSession: vi.fn(), findUnique: vi.fn() }));

vi.mock("./session", () => ({ readSession }));
vi.mock("@repo/database", () => ({
  db: { adminUser: { findUnique } },
  withDbRetry: (fn: () => unknown) => fn(),
  isTransientDbError: () => false,
}));

import { requireApiAdmin } from "./api-auth";

const ID = "11111111-1111-4111-8111-111111111111";
const admin = (totpEnabled: boolean) => ({
  userId: ID,
  name: "Admin",
  email: "admin@example.com",
  roleKey: "SUPER_ADMIN",
  isSuperAdmin: true,
  permissions: [],
  status: "ACTIVE",
  user: { totpEnabled },
});
const request = () => new Request("http://localhost/api/anything");

beforeEach(() => {
  vi.resetAllMocks();
  readSession.mockResolvedValue({ sub: ID });
});
afterEach(() => vi.unstubAllEnvs());

describe("requireApiAdmin: mandatory two-factor authentication", () => {
  it("refuses a password-only admin with 403 and a code the client can act on", async () => {
    findUnique.mockResolvedValue(admin(false));

    const result = await requireApiAdmin(request());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(403);
    expect(await result.response.json()).toMatchObject({ code: "2FA_SETUP_REQUIRED" });
  });

  it("lets an admin with 2FA through", async () => {
    findUnique.mockResolvedValue(admin(true));

    const result = await requireApiAdmin(request());

    expect(result.ok).toBe(true);
  });

  it("still refuses a password-only admin in production when someone sets the development switch", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ADMIN_2FA_REQUIRED", "false");
    findUnique.mockResolvedValue(admin(false));

    expect((await requireApiAdmin(request())).ok).toBe(false);
  });

  it("lets a password-only admin through only in development with the switch off", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ADMIN_2FA_REQUIRED", "false");
    findUnique.mockResolvedValue(admin(false));

    expect((await requireApiAdmin(request())).ok).toBe(true);
  });

  it("answers 401 with no session, before any 2FA check", async () => {
    readSession.mockResolvedValue(null);

    const result = await requireApiAdmin(request());

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });
});
