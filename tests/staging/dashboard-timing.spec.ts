/**
 * Times the admin dashboard (GET /) on a production build of admin-panel,
 * against staging through the latency proxy (production-like 80 ms RTT).
 * Run it with no admin-panel server running: it starts its own.
 *
 *   cold: restart the server with its data cache cleared, wait until it
 *         serves /login (which needs no database), then time the first
 *         dashboard load. This is the case the investor report saw (12.9 s).
 *   warm: repeat loads on a running server.
 *
 *   LABEL=after npx playwright test -c playwright.staging.config.ts dashboard-timing
 * Results append to tests/staging/results/dashboard-timing.jsonl.
 */
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "@playwright/test";
import { URLS, adminLogin } from "./helpers";

const ROOT = join(__dirname, "..", "..");
const COLD_ROUNDS = Number(process.env.COLD_ROUNDS ?? 5);
const WARM_ROUNDS = Number(process.env.WARM_ROUNDS ?? 10);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

let server: ChildProcess | null = null;

async function startServer() {
  rmSync(join(ROOT, "apps", "admin-panel", ".next", "cache"), { recursive: true, force: true });
  server = spawn(process.execPath, [join(ROOT, "tooling", "staging", "run.mjs"), "npm", "run", "start", "-w", "admin-panel"], {
    cwd: ROOT,
    env: { ...process.env, STAGING_DB_PORT: process.env.STAGING_DB_PORT ?? "55433" },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${URLS.admin}/login`)).ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("admin-panel did not start");
}

function stopServer() {
  if (!server?.pid) return;
  if (process.platform === "win32") execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" });
  else process.kill(-server.pid, "SIGKILL");
  server = null;
}

test.afterAll(stopServer);

test("admin dashboard response time", async ({ page }) => {
  test.setTimeout(15 * 60_000);
  await startServer();
  await adminLogin(page);

  const time = async () => {
    const t = performance.now();
    const res = await page.request.get(`${URLS.admin}/`, { maxRedirects: 0 });
    await res.body();
    if (res.status() !== 200) throw new Error(`dashboard answered ${res.status()}`);
    return Math.round(performance.now() - t);
  };

  await time(); // first load after login: not counted either way
  const warm: number[] = [];
  for (let i = 0; i < WARM_ROUNDS; i++) warm.push(await time());

  const cold: number[] = [];
  for (let i = 0; i < COLD_ROUNDS; i++) {
    stopServer();
    await startServer();
    cold.push(await time());
  }

  const result = { label: process.env.LABEL ?? "run", at: new Date().toISOString(), coldMs: cold, warmMs: warm, coldMedian: median(cold), warmMedian: median(warm) };
  console.log(JSON.stringify(result));
  mkdirSync(join(__dirname, "results"), { recursive: true });
  appendFileSync(join(__dirname, "results", "dashboard-timing.jsonl"), `${JSON.stringify(result)}\n`);
});
