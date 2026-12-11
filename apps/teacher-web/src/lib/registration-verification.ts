/**
 * Proving ownership of an email address during registration.
 *
 * 1. A 6-digit code is emailed; only its HMAC is stored, with a short TTL and
 *    a limited number of guesses.
 * 2. The correct code is exchanged, once, for a random proof token tied to
 *    that email address.
 * 3. Registration consumes the token, once. Without it no account is created
 *    and no password is attached to an existing one.
 *
 * Every step is a single Redis script, so parallel requests cannot spend a
 * guess, a code or a token twice.
 */
import { createHash, randomBytes } from "node:crypto";
import { maxOtpAttempts } from "./auth-limits";
import { authRedis, redisCall } from "./auth-redis";

export const REGISTRATION_CODE_TTL_SECONDS = 600;
const DEFAULT_PROOF_TTL_SECONDS = 1_800;

/** REG_PROOF_TTL_SECONDS: how long a verified address may take to submit the form. */
function proofTtlSeconds(): number {
  const value = Number(process.env.REG_PROOF_TTL_SECONDS);
  return Number.isInteger(value) && value >= 60 ? value : DEFAULT_PROOF_TTL_SECONDS;
}

/** Binds a stored code hash to this flow and this address (see lib/otp.ts). */
export const registrationCodeContext = (email: string) => `registration:${email}`;

const codeKey = (email: string) => `reg-otp:hash:${email}`;
const attemptsKey = (email: string) => `reg-otp:attempts:${email}`;
// Only a digest of the token is stored, so reading Redis does not yield tokens.
const proofKey = (token: string) => `reg-proof:${createHash("sha256").update(token).digest("hex")}`;
const proofValue = (email: string) => `registration:${email}`;

// KEYS: code, attempts. ARGV: max attempts.
// Returns {0} no code, {2} too many guesses (code destroyed), {1, hash}.
const TAKE_ATTEMPT_SCRIPT = `
local hash = redis.call('GET', KEYS[1])
if not hash then return {0} end
local used = redis.call('INCR', KEYS[2])
if used == 1 then
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl > 0 then redis.call('PEXPIRE', KEYS[2], ttl) end
end
if used > tonumber(ARGV[1]) then
  redis.call('DEL', KEYS[1], KEYS[2])
  return {2}
end
return {1, hash}
`;

// KEYS: code, attempts, proof. ARGV: expected hash, proof value, ttl seconds.
const EXCHANGE_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1], KEYS[2])
redis.call('SET', KEYS[3], ARGV[2], 'EX', tonumber(ARGV[3]))
return 1
`;

// KEYS: proof. ARGV: expected value. Returns remaining ms, or -1.
// A token presented with the wrong email is left alone.
const CONSUME_PROOF_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
local ttl = redis.call('PTTL', KEYS[1])
redis.call('DEL', KEYS[1])
return ttl
`;

// ── Development-only stand-in (no Redis configured) ─────────────────────────
type Entry = { value: string; expiresAt: number };
const globalStore = globalThis as unknown as { __lmRegistrationStore?: Map<string, Entry> };
const memory = (globalStore.__lmRegistrationStore ??= new Map<string, Entry>());

function read(key: string): Entry | null {
  const entry = memory.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return entry;
}

const write = (key: string, value: string, ttlMs: number) =>
  memory.set(key, { value, expiresAt: Date.now() + ttlMs });

// ── Operations ──────────────────────────────────────────────────────────────

/** Store a new code, replacing any earlier one and its guess count. */
export async function saveRegistrationCode(email: string, codeHash: string): Promise<void> {
  const redis = authRedis();
  if (!redis) {
    write(codeKey(email), codeHash, REGISTRATION_CODE_TTL_SECONDS * 1_000);
    memory.delete(attemptsKey(email));
    return;
  }
  await redisCall(async () => {
    const results = await redis
      .multi()
      .set(codeKey(email), codeHash, "EX", REGISTRATION_CODE_TTL_SECONDS)
      .del(attemptsKey(email))
      .exec();
    const failed = results?.find(([error]) => error);
    if (!results || failed) throw failed?.[0] ?? new Error("Could not store the code.");
  });
}

export type CodeAttempt =
  | { status: "ok"; codeHash: string }
  | { status: "missing" }
  | { status: "exhausted" };

/** Spend one guess and return the stored hash to compare against. */
export async function takeCodeAttempt(email: string): Promise<CodeAttempt> {
  const redis = authRedis();
  if (!redis) {
    const code = read(codeKey(email));
    if (!code) return { status: "missing" };
    const used = Number(read(attemptsKey(email))?.value ?? 0) + 1;
    if (used > maxOtpAttempts()) {
      memory.delete(codeKey(email));
      memory.delete(attemptsKey(email));
      return { status: "exhausted" };
    }
    write(attemptsKey(email), String(used), code.expiresAt - Date.now());
    return { status: "ok", codeHash: code.value };
  }

  const [state, codeHash] = (await redisCall(() =>
    redis.eval(TAKE_ATTEMPT_SCRIPT, 2, codeKey(email), attemptsKey(email), maxOtpAttempts())
  )) as [number, string?];
  if (state === 1 && codeHash) return { status: "ok", codeHash };
  return state === 2 ? { status: "exhausted" } : { status: "missing" };
}

/**
 * Swap a correctly guessed code for a proof token. Returns null if another
 * request used the code first.
 */
export async function exchangeCodeForProof(email: string, codeHash: string): Promise<string | null> {
  const token = randomBytes(32).toString("base64url");
  const redis = authRedis();
  if (!redis) {
    if (read(codeKey(email))?.value !== codeHash) return null;
    memory.delete(codeKey(email));
    memory.delete(attemptsKey(email));
    write(proofKey(token), proofValue(email), proofTtlSeconds() * 1_000);
    return token;
  }
  const done = await redisCall(() =>
    redis.eval(
      EXCHANGE_SCRIPT,
      3,
      codeKey(email),
      attemptsKey(email),
      proofKey(token),
      codeHash,
      proofValue(email),
      proofTtlSeconds()
    )
  );
  return done === 1 ? token : null;
}

/** Evidence that the caller owns `email`. Only consumeRegistrationProof makes one. */
export interface RegistrationProof {
  readonly email: string;
  /** Put the token back, for when the account could not be saved. */
  restore(): Promise<void>;
}

/** Use up a proof token. Null if it is unknown, expired, used, or for another email. */
export async function consumeRegistrationProof(
  token: unknown,
  email: string
): Promise<RegistrationProof | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const key = proofKey(token);
  const value = proofValue(email);
  const redis = authRedis();

  let remainingMs: number;
  if (!redis) {
    const entry = read(key);
    if (!entry || entry.value !== value) return null;
    memory.delete(key);
    remainingMs = entry.expiresAt - Date.now();
  } else {
    remainingMs = (await redisCall(() => redis.eval(CONSUME_PROOF_SCRIPT, 1, key, value))) as number;
    if (remainingMs < 0) return null;
  }

  return {
    email,
    async restore() {
      if (remainingMs <= 0) return;
      if (!redis) {
        write(key, value, remainingMs);
        return;
      }
      await redisCall(() => redis.set(key, value, "PX", remainingMs, "NX"));
    },
  };
}
