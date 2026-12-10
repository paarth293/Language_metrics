/**
 * Start the three production builds against the staging stack, with the
 * isolated environment from run.mjs:  node tooling/staging/start.mjs
 *   teacher-web :3000, admin-panel :3001, student-web :3002
 * Ctrl+C stops all three.
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stagingEnv } from "./run.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const env = stagingEnv();
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const children = ["teacher-web", "admin-panel", "student-web"].map((app) => {
  const child = spawn(npm, ["start", "-w", app], { cwd: root, env, shell: process.platform === "win32" });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) if (line) process.stdout.write(`[${app}] ${line}\n`);
    });
  }
  child.on("exit", (code) => console.log(`[${app}] exited with code ${code}`));
  return child;
});

const stop = () => {
  for (const child of children) child.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
