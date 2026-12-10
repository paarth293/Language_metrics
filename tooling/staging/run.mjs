/**
 * Run a command against the local staging stack, cut off from every real
 * service:   node tooling/staging/run.mjs <command> [args...]
 *   e.g.     node tooling/staging/run.mjs npm run build -w admin-panel
 *
 * Next.js loads each app's .env underneath process.env, and dotenv-expand
 * keeps any key already present, even an empty one. So every key below is
 * set: the database and Redis point at the containers, and every external
 * service (payments, email, video, storage, OAuth, alerts) is blanked, so a
 * staging run can never charge a card, send an email or reach production.
 *
 * Keys generated here (JWT pair, TOTP and cron secrets) live in
 * tooling/staging/.secrets.json, which is gitignored and staging-only.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const secretsFile = join(here, ".secrets.json");

function secrets() {
  if (existsSync(secretsFile)) return JSON.parse(readFileSync(secretsFile, "utf8"));
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const made = {
    JWT_PRIVATE_KEY: privateKey,
    JWT_PUBLIC_KEY: publicKey,
    JWT_SECRET: randomBytes(32).toString("hex"),
    TOTP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    CRON_SECRET: randomBytes(24).toString("hex"),
    MONITORING_API_KEY: randomBytes(24).toString("hex"),
  };
  writeFileSync(secretsFile, JSON.stringify(made, null, 2));
  return made;
}

/** STAGING_DB_PORT=55433 routes through latency-proxy.mjs for production-like timings. */
const DB = `postgresql://lm:lm_staging@localhost:${process.env.STAGING_DB_PORT || "55432"}/lm_staging`;

/** Every external integration the apps read, blanked. */
const BLANK = [
  "CASHFREE_CLIENT_ID", "CASHFREE_CLIENT_SECRET", "CASHFREE_ENV",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
  "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_URL", "LIVEKIT_WS_URL",
  "LIVEKIT_RECORDING_ACCESS_KEY", "LIVEKIT_RECORDING_SECRET_KEY", "LIVEKIT_RECORDING_BUCKET", "LIVEKIT_RECORDING_ENDPOINT", "LIVEKIT_RECORDING_REGION",
  "RESEND_API_KEY", "ZOHO_EMAIL", "ZOHO_APP_PASSWORD", "ZOHO_SMTP_HOST", "ZOHO_SMTP_PORT", "EMAIL_FROM", "INVOICE_EMAIL_FROM",
  "SUPABASE_URL", "SUPABASE_SERVICE_KEY", "STORAGE_PROVIDER", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY",
  "STORAGE_ENDPOINT", "STORAGE_PUBLIC_URL", "STORAGE_REGION", "INVOICE_STORAGE_BUCKET", "INVOICE_STORAGE_PROVIDER",
  "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_BUCKET_NAME", "S3_ENDPOINT", "S3_REGION",
  "OPS_ALERT_WEBHOOK_URL", "PAYMENT_ALERT_WEBHOOK_URL", "SENTRY_DSN", "NEXT_PUBLIC_SENTRY_DSN", "NEXT_PUBLIC_VAPID_KEY", "VERCEL_ENV",
];

export function stagingEnv() {
  const env = { ...process.env };
  for (const key of BLANK) env[key] = "";
  Object.assign(env, secrets(), {
    DATABASE_URL: DB,
    DIRECT_URL: DB,
    STAGING_DATABASE_URL: DB,
    REDIS_URL: "redis://localhost:56379",
    INVOICE_ENABLED: "false",
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    NEXT_PUBLIC_API_URL: "http://localhost:3000",
    NEXT_PUBLIC_BASE_URL: "http://localhost:3002",
    NEXT_PUBLIC_ADMIN_URL: "http://localhost:3001",
    ADMIN_PANEL_URL: "http://localhost:3001",
    APP_URL: "http://localhost:3002",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  return env;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) {
    console.error("usage: node tooling/staging/run.mjs <command> [args...]");
    process.exit(2);
  }
  const child = spawn(cmd, args, { env: stagingEnv(), stdio: "inherit", shell: process.platform === "win32" });
  child.on("exit", (code) => process.exit(code ?? 1));
}
