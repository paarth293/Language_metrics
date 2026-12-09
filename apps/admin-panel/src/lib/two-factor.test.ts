import { beforeEach, describe, expect, it, vi } from "vitest";

const { updateMany, findUnique, verify } = vi.hoisted(() => ({
  updateMany: vi.fn(),
  findUnique: vi.fn(),
  verify: vi.fn(),
}));

vi.mock("@repo/database", () => ({ db: { user: { updateMany, findUnique } } }));
vi.mock("./totp", () => ({
  createTotpSecret: () => "JBSWY3DPEHPK3PXPJBSW",
  encryptSecret: (s: string) => `enc(${s})`,
  totpAuthUri: (secret: string, label: string) => `otpauth://totp/LM:${label}?secret=${secret}`,
  verifyTotpCode: verify,
  generateBackupCodes: async () => ({ plain: ["aaaa", "bbbb"], hashes: ["h1", "h2"] }),
}));

import { beginSetup, confirmSetup, isTwoFactorSetupPath, twoFactorRequired, usesEmailTwoFactor } from "./two-factor";

const USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => vi.resetAllMocks());

describe("twoFactorRequired", () => {
  it("is always on in production, even when the switch says false", () => {
    expect(twoFactorRequired({ NODE_ENV: "production", ADMIN_2FA_REQUIRED: "false" })).toBe(true);
    expect(twoFactorRequired({ NODE_ENV: "production" })).toBe(true);
  });

  it("is on by default elsewhere and can be relaxed only explicitly", () => {
    expect(twoFactorRequired({ NODE_ENV: "development" })).toBe(true);
    expect(twoFactorRequired({ NODE_ENV: "development", ADMIN_2FA_REQUIRED: "0" })).toBe(true);
    expect(twoFactorRequired({ NODE_ENV: "development", ADMIN_2FA_REQUIRED: "false" })).toBe(false);
  });
});

describe("isTwoFactorSetupPath", () => {
  it("matches the setup page only", () => {
    expect(isTwoFactorSetupPath("/settings/two-factor")).toBe(true);
    expect(isTwoFactorSetupPath("/settings/two-factor/x")).toBe(true);
    expect(isTwoFactorSetupPath("/settings/two-factor-evil")).toBe(false);
    expect(isTwoFactorSetupPath("/payments")).toBe(false);
    expect(isTwoFactorSetupPath("")).toBe(false);
  });
});

describe("beginSetup", () => {
  it("stores the new secret encrypted, only while 2FA is off, and returns what the app needs", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    const result = await beginSetup(USER, "admin@example.com");

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: USER, totpEnabled: false },
      data: { totpSecret: "enc(JBSWY3DPEHPK3PXPJBSW)" },
    });
    expect(result).toEqual({
      ok: true,
      manualKey: "JBSW Y3DP EHPK 3PXP JBSW",
      otpauthUri: "otpauth://totp/LM:admin@example.com?secret=JBSWY3DPEHPK3PXPJBSW",
    });
  });

  it("refuses to replace the secret of an admin who already has 2FA on", async () => {
    updateMany.mockResolvedValue({ count: 0 });

    expect(await beginSetup(USER, "admin@example.com")).toEqual({ ok: false, error: expect.stringContaining("already on") });
  });
});

describe("confirmSetup", () => {
  const pending = { totpEnabled: false, totpSecret: "enc(secret)" };

  it("turns 2FA on with a valid code and returns the backup codes once, storing only hashes", async () => {
    findUnique.mockResolvedValue(pending);
    verify.mockResolvedValue(true);
    updateMany.mockResolvedValue({ count: 1 });

    const result = await confirmSetup(USER, "123 456");

    expect(verify).toHaveBeenCalledWith("enc(secret)", "123456");
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: USER, totpEnabled: false, totpSecret: "enc(secret)" },
      data: { totpEnabled: true, backupCodes: ["h1", "h2"] },
    });
    expect(result).toEqual({ ok: true, backupCodes: ["aaaa", "bbbb"] });
  });

  it.each(["", "12345", "1234567", "abcdef"])("rejects a malformed code %j without a lookup", async (code) => {
    expect((await confirmSetup(USER, code)).ok).toBe(false);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("rejects a wrong code and leaves 2FA off", async () => {
    findUnique.mockResolvedValue(pending);
    verify.mockResolvedValue(false);

    expect(await confirmSetup(USER, "000000")).toEqual({ ok: false, error: expect.stringContaining("not valid") });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("asks to start again when setup was never started", async () => {
    findUnique.mockResolvedValue({ totpEnabled: false, totpSecret: null });

    expect(await confirmSetup(USER, "123456")).toEqual({ ok: false, error: expect.stringContaining("Start again") });
  });

  it("refuses when 2FA is already on", async () => {
    findUnique.mockResolvedValue({ totpEnabled: true, totpSecret: "enc(secret)" });

    expect((await confirmSetup(USER, "123456")).ok).toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });

  it("does not turn 2FA on if setup was restarted in another tab after the code was checked", async () => {
    findUnique.mockResolvedValue(pending);
    verify.mockResolvedValue(true);
    updateMany.mockResolvedValue({ count: 0 });

    expect(await confirmSetup(USER, "123456")).toEqual({ ok: false, error: expect.stringContaining("restarted") });
  });
});

describe("usesEmailTwoFactor", () => {
  const env = { ADMIN_EMAIL_2FA_EMAILS: " Boss@Example.com , other@example.com " };

  it("matches listed emails regardless of case and spacing", () => {
    expect(usesEmailTwoFactor("boss@example.com", env)).toBe(true);
    expect(usesEmailTwoFactor("OTHER@example.com", env)).toBe(true);
  });

  it("is off for everyone else and when the list is unset or empty", () => {
    expect(usesEmailTwoFactor("admin@example.com", env)).toBe(false);
    expect(usesEmailTwoFactor("boss@example.com", {})).toBe(false);
    expect(usesEmailTwoFactor("", { ADMIN_EMAIL_2FA_EMAILS: "," })).toBe(false);
  });
});
