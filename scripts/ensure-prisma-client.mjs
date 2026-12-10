/**
 * Runs before `npm run dev*`. Generates the Prisma client only when it is
 * missing or out of date.
 *
 * `prisma generate` took 17-27 s on a Windows laptop and ran on every dev
 * start, although the schema rarely changes. On Windows it also fails with
 * EPERM while another dev server has the query engine loaded, which stopped a
 * second app from starting.
 *
 * The stamp covers the source schema, the copy Prisma keeps beside the
 * generated client and the client version, so an edited schema, an upgraded
 * Prisma or a manual generate from another branch all trigger a new generate.
 * `npm run db:generate` still forces one.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = path.join(root, "packages/database/prisma/schema.prisma");
const require = createRequire(path.join(root, "packages/database/package.json"));

const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Where the client is generated, and a fingerprint of it, or null if incomplete. */
function inspectClient() {
  try {
    const manifest = require.resolve("@prisma/client/package.json");
    const directory = path.resolve(path.dirname(manifest), "../../.prisma/client");
    const generatedSchema = path.join(directory, "schema.prisma");
    const complete =
      existsSync(path.join(directory, "index.js")) &&
      existsSync(generatedSchema) &&
      readdirSync(directory).some((name) => name.includes("query_engine"));
    if (!complete) return null;
    const { version } = JSON.parse(readFileSync(manifest, "utf8"));
    return {
      stamp: path.join(directory, ".dev-stamp"),
      fingerprint: `${version}:${hash(schema)}:${hash(generatedSchema)}`,
    };
  } catch {
    return null;
  }
}

const before = inspectClient();
if (before && existsSync(before.stamp) && readFileSync(before.stamp, "utf8") === before.fingerprint) {
  console.log("Prisma client is up to date, skipping generate.");
  process.exit(0);
}

const result = spawnSync("npm run db:generate", { cwd: root, stdio: "inherit", shell: true });
if (result.status !== 0) process.exit(result.status ?? 1);

const after = inspectClient();
if (after) writeFileSync(after.stamp, after.fingerprint);
