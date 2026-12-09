import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  PaymentCryptoError,
  decryptField,
  encryptField,
  isPaymentCryptoConfigured,
  maskAccountNumber,
  maskUpiId,
} from "./payment-crypto";

const key = () => randomBytes(32).toString("base64");
const env = { PAYMENT_DETAILS_ENCRYPTION_KEY: key() };
const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

describe("encrypting bank and UPI details at rest", () => {
  it("round-trips a value and never stores it in the clear", () => {
    const stored = encryptField("123456789012", T1, "accountNumber", env);
    expect(stored).not.toContain("123456789012");
    expect(stored.startsWith("v1.")).toBe(true);
    expect(decryptField(stored, T1, "accountNumber", env)).toBe("123456789012");
  });

  it("uses a fresh nonce each time, so equal inputs never produce equal ciphertexts", () => {
    const a = encryptField("123456789012", T1, "accountNumber", env);
    const b = encryptField("123456789012", T1, "accountNumber", env);
    expect(a).not.toBe(b);
  });

  it("is bound to the teacher and the field: a copied ciphertext does not decrypt elsewhere", () => {
    const stored = encryptField("123456789012", T1, "accountNumber", env);
    expect(() => decryptField(stored, T2, "accountNumber", env)).toThrow(PaymentCryptoError);
    expect(() => decryptField(stored, T1, "upiId", env)).toThrow(PaymentCryptoError);
  });

  it("detects tampering", () => {
    const stored = encryptField("123456789012", T1, "accountNumber", env);
    const [id, nonce, tag, ct] = stored.split(".") as [string, string, string, string];
    const flipped = Buffer.from(ct, "base64url");
    flipped[0] = flipped[0]! ^ 1;
    expect(() => decryptField([id, nonce, tag, flipped.toString("base64url")].join("."), T1, "accountNumber", env)).toThrow(/could not be decrypted/);
    expect(() => decryptField("garbage", T1, "accountNumber", env)).toThrow(/not a valid ciphertext/);
  });

  it("fails closed with no key, and refuses a key of the wrong size", () => {
    expect(() => encryptField("x", T1, "f", {})).toThrow(/not configured/);
    expect(isPaymentCryptoConfigured({})).toBe(false);
    expect(isPaymentCryptoConfigured(env)).toBe(true);
    expect(() => encryptField("x", T1, "f", { PAYMENT_DETAILS_ENCRYPTION_KEY: "tooshort" })).toThrow(/32 bytes/);
  });

  it("rotates keys: the new key encrypts, the old key still decrypts what it wrote", () => {
    const k1 = key();
    const k2 = key();
    const before = encryptField("123456789012", T1, "accountNumber", { PAYMENT_DETAILS_ENCRYPTION_KEYS: `v1:${k1}` });
    const rotated = { PAYMENT_DETAILS_ENCRYPTION_KEYS: `v2:${k2},v1:${k1}` };
    expect(encryptField("x", T1, "f", rotated).startsWith("v2.")).toBe(true);
    expect(decryptField(before, T1, "accountNumber", rotated)).toBe("123456789012");
    // Dropping the old key makes old values unreadable rather than wrong.
    expect(() => decryptField(before, T1, "accountNumber", { PAYMENT_DETAILS_ENCRYPTION_KEYS: `v2:${k2}` })).toThrow(/No key/);
  });
});

describe("masking", () => {
  it("keeps only the last four digits of an account number", () => {
    expect(maskAccountNumber("123456789012")).toBe("XXXXXXXX9012");
    expect(maskAccountNumber("1234 5678 9012 3456")).toBe("XXXXXXXX3456");
    expect(maskAccountNumber("123456789")).toBe("XXXXX6789");
    expect(maskAccountNumber("123456789012")).not.toContain("1234");
  });

  it("hides the name part of a UPI id but keeps the handle", () => {
    expect(maskUpiId("rahul.k@okhdfcbank")).toBe("ra****@okhdfcbank");
    expect(maskUpiId("ab@ybl")).toBe("a****@ybl");
    expect(maskUpiId("no-at-sign")).toBe("****");
  });
});
