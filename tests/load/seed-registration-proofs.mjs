// Prepares a registration burst on STAGING: writes one email-verification proof
// token per synthetic student straight into the staging Redis, so the load test
// does not need to read 500 inboxes. The app itself has no bypass: this works
// only for whoever already holds the staging Redis password.
//
//   I_CONFIRM_NOT_PRODUCTION=yes STAGING_REDIS_URL=rediss://... COUNT=200 \
//     node tests/load/seed-registration-proofs.mjs
//
// Writes tests/load/proofs.local.json (git-ignored). Tokens last 30 minutes.
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Redis from "ioredis";

// A separate variable name on purpose: REDIS_URL in a local .env may be production.
const url = process.env.STAGING_REDIS_URL;
if (process.env.I_CONFIRM_NOT_PRODUCTION !== "yes" || !url) {
  console.error("Set STAGING_REDIS_URL and I_CONFIRM_NOT_PRODUCTION=yes. Never point this at production.");
  process.exit(1);
}

const count = Number(process.env.COUNT || 200);
const run = process.env.RUN_ID || Date.now().toString(36);
const redis = new Redis(url, { maxRetriesPerRequest: 1 });

const students = [];
const pipeline = redis.pipeline();
for (let i = 0; i < count; i++) {
  const email = `loadtest-${run}-${i}@example.test`;
  const token = randomBytes(32).toString("base64url");
  const key = `reg-proof:${createHash("sha256").update(token).digest("hex")}`;
  pipeline.set(key, `registration:${email}`, "EX", 1800);
  students.push({ email, token });
}
const results = await pipeline.exec();
await redis.quit();
const failed = results.find(([error]) => error);
if (failed) throw failed[0];

const out = fileURLToPath(new URL("./proofs.local.json", import.meta.url));
writeFileSync(out, JSON.stringify({ run, students }));
console.log(`Prepared ${count} students (run ${run}) in ${out}`);
