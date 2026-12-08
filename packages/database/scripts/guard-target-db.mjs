/**
 * Refuse to run a data-mutating script against a non-local database unless the
 * operator has named the target host on purpose.
 *
 * Why: the developer `.env` can hold production credentials, so
 * `npm run db:seed`, `credit-coins`, `backfill-coins` and friends would
 * otherwise write to production silently. (Audit finding D-1.)
 *
 * Usage:   import { assertSafeTarget } from "./guard-target-db.mjs";
 *          assertSafeTarget("credit-coins");   // before touching Prisma
 *
 * To run against a remote database deliberately:
 *          CONFIRM_DB_HOST=<the host printed in the refusal> npm run ...
 *
 * Only the host is ever printed. Credentials never are.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"]);

/** Host of a postgres URL, or null if it can't be parsed. Never throws. */
export function hostOf(url) {
  if (typeof url !== "string" || url.length === 0) return null;
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Pull DATABASE_URL out of the repo-root .env when the process didn't load it
 *  (Prisma reads .env itself, so the script may not see it in process.env). */
function readDotEnvValue(key) {
  const here = dirname(fileURLToPath(import.meta.url));
  let dir = resolve(here);
  for (let i = 0; i < 6; i++) {
    const file = join(dir, ".env");
    if (existsSync(file)) {
      const line = readFileSync(file, "utf8")
        .split(/\r?\n/)
        .find((l) => l.startsWith(`${key}=`));
      if (line) return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, "");
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Pure decision, exported for tests.
 * @returns {{ ok: true } | { ok: false, host: string | null, reason: string }}
 */
export function checkTarget({ databaseUrl, directUrl, confirmHost }) {
  const hosts = [hostOf(databaseUrl), hostOf(directUrl)].filter(Boolean);
  if (hosts.length === 0) {
    return { ok: false, host: null, reason: "DATABASE_URL is not set or cannot be parsed." };
  }
  const remote = hosts.filter((h) => !LOCAL_HOSTS.has(h));
  if (remote.length === 0) return { ok: true };
  const confirmed = (confirmHost ?? "").trim().toLowerCase();
  if (confirmed && remote.every((h) => h === confirmed)) return { ok: true };
  return {
    ok: false,
    host: remote[0],
    reason: `Target database host "${remote[0]}" is not local.`,
  };
}

export function assertSafeTarget(scriptName) {
  const verdict = checkTarget({
    databaseUrl: process.env.DATABASE_URL ?? readDotEnvValue("DATABASE_URL"),
    directUrl: process.env.DIRECT_URL ?? readDotEnvValue("DIRECT_URL"),
    confirmHost: process.env.CONFIRM_DB_HOST,
  });
  if (verdict.ok) return;
  console.error(
    [
      `[${scriptName}] refusing to run: ${verdict.reason}`,
      verdict.host
        ? `If you really mean to modify that database, re-run with CONFIRM_DB_HOST=${verdict.host}`
        : "Set DATABASE_URL to a local database.",
      "Nothing was changed.",
    ].join("\n")
  );
  process.exit(1);
}
