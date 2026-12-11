import { describe, it, expect, vi } from "vitest";
import bcrypt from "bcryptjs";
import { generateOtp, hashOtp, compareOtp } from "./otp";

describe("OTP Utilities", () => {
  describe("generateOtp", () => {
    it("should generate a 6-digit numeric string", () => {
      const otp = generateOtp();
      expect(typeof otp).toBe("string");
      expect(otp).toHaveLength(6);
      expect(otp).toMatch(/^\d{6}$/);
    });

    it("should generate OTPs in the range 100000–999999", () => {
      // Run multiple times to verify range
      for (let i = 0; i < 50; i++) {
        const otp = generateOtp();
        const num = parseInt(otp, 10);
        expect(num).toBeGreaterThanOrEqual(100000);
        expect(num).toBeLessThan(1000000);
      }
    });

    it("should generate unique OTPs across calls", () => {
      const otps = new Set<string>();
      for (let i = 0; i < 20; i++) {
        otps.add(generateOtp());
      }
      // With 900,000 possible values, 20 should almost certainly be unique
      expect(otps.size).toBeGreaterThanOrEqual(15);
    });
  });

  const CONTEXT = "registration:a@example.test";

  describe("hashOtp", () => {
    it("returns an HMAC, not the code", async () => {
      const hash = await hashOtp("123456", CONTEXT);
      expect(hash).toMatch(/^h1:[0-9a-f]{64}$/);
      expect(hash).not.toContain("123456");
    });

    it("should produce different hashes for different OTPs", async () => {
      expect(await hashOtp("123456", CONTEXT)).not.toBe(await hashOtp("654321", CONTEXT));
    });

    it("binds the hash to its purpose and owner", async () => {
      const hash = await hashOtp("123456", CONTEXT);
      expect(await compareOtp("123456", hash, "registration:b@example.test")).toBe(false);
      expect(await compareOtp("123456", hash, "password-reset:a@example.test")).toBe(false);
    });

    it("depends on the server secret", async () => {
      vi.stubEnv("OTP_HMAC_SECRET", "first-secret");
      const first = await hashOtp("123456", CONTEXT);
      vi.stubEnv("OTP_HMAC_SECRET", "second-secret");
      expect(await hashOtp("123456", CONTEXT)).not.toBe(first);
      expect(await compareOtp("123456", first, CONTEXT)).toBe(false);
      vi.unstubAllEnvs();
    });
  });

  describe("compareOtp", () => {
    it("should return true for a correct OTP", async () => {
      const hash = await hashOtp("567890", CONTEXT);
      expect(await compareOtp("567890", hash, CONTEXT)).toBe(true);
    });

    it("should return false for an incorrect OTP", async () => {
      const hash = await hashOtp("123456", CONTEXT);
      expect(await compareOtp("000000", hash, CONTEXT)).toBe(false);
    });

    it("should return false for empty OTP against a valid hash", async () => {
      const hash = await hashOtp("123456", CONTEXT);
      expect(await compareOtp("", hash, CONTEXT)).toBe(false);
    });

    it("still accepts a bcrypt hash issued before the change", async () => {
      const legacy = await bcrypt.hash("123456", 4);
      expect(await compareOtp("123456", legacy, CONTEXT)).toBe(true);
      expect(await compareOtp("000000", legacy, CONTEXT)).toBe(false);
    });

    it("should work with generated OTPs end-to-end", async () => {
      const otp = generateOtp();
      const hash = await hashOtp(otp, CONTEXT);

      // Correct OTP matches
      expect(await compareOtp(otp, hash, CONTEXT)).toBe(true);

      // Wrong OTP does not match
      const wrongOtp = otp === "123456" ? "654321" : "123456";
      expect(await compareOtp(wrongOtp, hash, CONTEXT)).toBe(false);
    });
  });
});
