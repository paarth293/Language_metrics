/**
 * Encryption at rest for teachers' bank account numbers and UPI ids.
 *
 * AES-256-GCM with a random 96-bit nonce per value. The teacher and the field
 * name are bound in as additional authenticated data, so a ciphertext copied
 * from one teacher's row (or from the UPI column into the account-number
 * column) fails to decrypt instead of quietly revealing the wrong thing.
 *
 * Stored form: `v1.<nonce>.<tag>.<ciphertext>` (base64url). The leading key id
 * lets a new key be introduced without re-encrypting everything at once.
 *
 * Keys come from the environment and nothing else. If none is configured every
 * operation fails closed; there is deliberately no built-in fallback key.
 *
 *   PAYMENT_DETAILS_ENCRYPTION_KEYS  "v2:<key>,v1:<key>"   first entry encrypts, all decrypt
 *   PAYMENT_DETAILS_ENCRYPTION_KEY   "<key>"               shorthand for a single key, id v1
 *
 * A key is 32 random bytes as 64 hex characters or base64 (e.g. `openssl rand -base64 32`).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export class PaymentCryptoError extends Error {
  constructor(message: string, readonly code: "NOT_CONFIGURED" | "BAD_KEY" | "BAD_CIPHERTEXT") {
    super(message);
    this.name = "PaymentCryptoError";
  }
}

type Env = Record<string, string | undefined>;
interface Keyring {
  currentId: string;
  keys: Map<string, Buffer>;
}

function parseKey(raw: string, label: string): Buffer {
  const value = raw.trim();
  const bytes = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (bytes.length !== 32) {
    throw new PaymentCryptoError(`${label} must be 32 bytes (64 hex characters or base64).`, "BAD_KEY");
  }
  return bytes;
}

export function loadKeyring(env: Env = process.env): Keyring {
  const keys = new Map<string, Buffer>();
  let currentId: string | null = null;

  const list = env.PAYMENT_DETAILS_ENCRYPTION_KEYS?.trim();
  if (list) {
    for (const part of list.split(",")) {
      const sep = part.indexOf(":");
      const id = part.slice(0, sep).trim();
      if (sep < 1 || !/^v\d+$/.test(id)) {
        throw new PaymentCryptoError("PAYMENT_DETAILS_ENCRYPTION_KEYS entries must look like v1:<key>.", "BAD_KEY");
      }
      keys.set(id, parseKey(part.slice(sep + 1), `Key ${id}`));
      currentId ??= id;
    }
  } else if (env.PAYMENT_DETAILS_ENCRYPTION_KEY?.trim()) {
    keys.set("v1", parseKey(env.PAYMENT_DETAILS_ENCRYPTION_KEY, "PAYMENT_DETAILS_ENCRYPTION_KEY"));
    currentId = "v1";
  }

  if (!currentId) {
    throw new PaymentCryptoError(
      "Payment details encryption is not configured (set PAYMENT_DETAILS_ENCRYPTION_KEY).",
      "NOT_CONFIGURED"
    );
  }
  return { currentId, keys };
}

/** True when a key is configured; lets a caller answer "unavailable" without a stack trace. */
export function isPaymentCryptoConfigured(env: Env = process.env): boolean {
  try {
    loadKeyring(env);
    return true;
  } catch {
    return false;
  }
}

const b64 = (buf: Buffer) => buf.toString("base64url");
const aad = (teacherId: string, field: string) => Buffer.from(`lm-payment:${teacherId}:${field}`, "utf8");

export function encryptField(plaintext: string, teacherId: string, field: string, env: Env = process.env): string {
  const { currentId, keys } = loadKeyring(env);
  const key = keys.get(currentId)!;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(teacherId, field));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [currentId, b64(nonce), b64(cipher.getAuthTag()), b64(ciphertext)].join(".");
}

export function decryptField(stored: string, teacherId: string, field: string, env: Env = process.env): string {
  const parts = stored.split(".");
  if (parts.length !== 4) throw new PaymentCryptoError("Stored value is not a valid ciphertext.", "BAD_CIPHERTEXT");
  const [keyId, nonce, tag, ciphertext] = parts as [string, string, string, string];
  const { keys } = loadKeyring(env);
  const key = keys.get(keyId);
  if (!key) throw new PaymentCryptoError(`No key is configured for ${keyId}.`, "BAD_KEY");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64url"));
    decipher.setAAD(aad(teacherId, field));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    // Wrong key, wrong teacher/field, or tampering: indistinguishable on purpose.
    throw new PaymentCryptoError("Stored value could not be decrypted.", "BAD_CIPHERTEXT");
  }
}

/** XXXXXX1234: only the last four digits survive. Pure ASCII so it prints in every PDF and email. */
export function maskAccountNumber(accountNumber: string): string {
  const digits = accountNumber.replace(/\s+/g, "");
  const last4 = digits.slice(-4);
  return `${"X".repeat(Math.max(4, Math.min(digits.length - 4, 8)))}${last4}`;
}

/** ra****@okhdfcbank: the handle is kept (it names the bank app), the name is hidden. */
export function maskUpiId(upiId: string): string {
  const at = upiId.lastIndexOf("@");
  if (at < 1) return "****";
  const name = upiId.slice(0, at);
  return `${name.slice(0, name.length >= 3 ? 2 : 1)}****${upiId.slice(at)}`;
}
