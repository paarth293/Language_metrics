// Every scheduled cron path must exist and must enforce CRON_SECRET. A new
// cron added to vercel.json without the check would otherwise be public.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const appRoot = join(__dirname, "..", "..", "..", "..");
const cronDir = __dirname;
const vercel = JSON.parse(readFileSync(join(appRoot, "vercel.json"), "utf8")) as { crons?: { path: string }[] };

describe("cron routes", () => {
  it.each((vercel.crons ?? []).map((c) => c.path))("%s has a route", (path) => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path comes from this app's own vercel.json.
    expect(existsSync(join(appRoot, "src", "app", path, "route.ts"))).toBe(true);
  });

  const routes = readdirSync(cronDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

  it.each(routes)("%s fails closed on CRON_SECRET with a constant-time check", (name) => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- name comes from listing this folder.
    const src = readFileSync(join(cronDir, name, "route.ts"), "utf8");
    expect(src).toContain("process.env.CRON_SECRET");
    expect(src).toMatch(/if \(!secret\)/);
    expect(src).toContain("timingSafeEqual");
    expect(src).toMatch(/status: 401/);
  });
});
