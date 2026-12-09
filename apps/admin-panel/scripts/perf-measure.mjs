// Read-only performance harness for the admin panel (run it against `next start`, not `next dev`).
//
//   node scripts/perf-measure.mjs <stateFile> <outFile.json> [--runs 3] [--vps 1440x900,768x1024,390x844] [--routes /a,/b]
//
// Per route and viewport it records median TTFB, FCP, LCP, CLS, an approximate TBT
// (sum of long-task time above 50ms), JS transfer size, request count and duplicate
// requests. Then it measures client-side sidebar navigation and the mobile drawer.
// It only navigates and clicks sidebar/menu controls — it never submits forms.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");

const base = process.env.ADMIN_URL ?? "http://localhost:3001";
const [stateFile, outFile] = process.argv.slice(2, 4);
const flag = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const runs = Number(flag("runs", "3"));
const navOnly = process.argv.includes("--nav-only");
const dwell = Number(flag("dwell", "0")); // ms to hover a sidebar link before clicking (real users hover first)
const vps = flag("vps", "1440x900,768x1024,390x844").split(",");
const ROUTES = (flag("routes") ?? [
  "/", "/analytics", "/students", "/teachers", "/admin-users", "/languages", "/courses", "/classes",
  "/payments", "/invoices", "/payouts", "/complaints", "/reviews", "/recordings", "/coupons",
  "/notifications", "/live", "/security", "/settings", "/legal", "/audit-logs",
].join(",")).split(",");

const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const round = (n, d = 0) => (n === null || n === undefined ? null : Math.round(n * 10 ** d) / 10 ** d);

const INIT = () => {
  window.__perf = { lcp: 0, cls: 0, tbt: 0, fcp: 0 };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 50) window.__perf.tbt += e.duration - 50; }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") window.__perf.fcp = e.startTime; }).observe({ type: "paint", buffered: true });
  } catch {}
};

const browser = await chromium.launch();
let state = JSON.parse(fs.readFileSync(stateFile, "utf8")); // refresh tokens rotate: always continue from the newest cookies
const out = { env: { server: base, runs, note: "local machine, production build, remote production database; not real-user data" }, pages: [], nav: [], drawer: [] };

for (const vp of navOnly ? [] : vps) {
  const [w, h] = vp.split("x").map(Number);
  const mobile = w <= 430;
  for (const route of ROUTES) {
    const samples = [];
    for (let i = 0; i < runs; i++) {
      const ctx = await browser.newContext({ storageState: state, viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
      const page = await ctx.newPage();
      await page.addInitScript(INIT);
      if (mobile) { const cdp = await ctx.newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
      const reqs = [];
      page.on("request", (r) => reqs.push(`${r.method()} ${r.url().replace(/\?.*$/, "")}`));
      try {
        await page.goto(`${base}${route}`, { waitUntil: "load", timeout: 90000 });
        await page.waitForTimeout(1500);
        if (new URL(page.url()).pathname === "/login") { samples.push({ error: "session lost" }); await ctx.close(); continue; }
        state = await ctx.storageState();
        const m = await page.evaluate(() => {
          const nav = performance.getEntriesByType("navigation")[0];
          const res = performance.getEntriesByType("resource");
          const js = res.filter((r) => r.initiatorType === "script" || /\.js(\?|$)/.test(r.name));
          return {
            ttfb: nav.responseStart, domContentLoaded: nav.domContentLoadedEventEnd, load: nav.loadEventEnd,
            fcp: window.__perf.fcp, lcp: window.__perf.lcp, cls: window.__perf.cls, tbt: window.__perf.tbt,
            jsKB: js.reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0) / 1024,
            requests: res.length + 1,
          };
        });
        const counts = {}; for (const r of reqs) counts[r] = (counts[r] || 0) + 1;
        m.duplicates = Object.entries(counts).filter(([, c]) => c > 1).map(([r, c]) => `${r} x${c}`);
        samples.push(m);
      } catch (e) { samples.push({ error: e.message.split("\n")[0] }); }
      await ctx.close();
    }
    const ok = samples.filter((s) => !s.error);
    const med = (k) => round(median(ok.map((s) => s[k])), k === "cls" ? 3 : 0);
    const rec = { viewport: vp, route, ok: ok.length, errors: samples.length - ok.length, ttfb: med("ttfb"), fcp: med("fcp"), lcp: med("lcp"), cls: med("cls"), tbt: med("tbt"), jsKB: med("jsKB"), requests: med("requests"), duplicates: [...new Set(ok.flatMap((s) => s.duplicates))] };
    out.pages.push(rec);
    fs.writeFileSync(outFile, JSON.stringify(out, null, 2)); // incremental: a crash keeps what was measured
    console.log(`${vp.padEnd(9)} ${route.padEnd(16)} ttfb ${rec.ttfb} fcp ${rec.fcp} lcp ${rec.lcp} cls ${rec.cls} tbt ${rec.tbt} js ${rec.jsKB}KB req ${rec.requests} dup ${rec.duplicates.length}${rec.errors ? " ERR" + rec.errors : ""}`);
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
}

// Client-side navigation through the sidebar (desktop) and drawer interactions (mobile).
{
  const ctx = await browser.newContext({ storageState: state, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const targets = ["/students", "/teachers", "/payments", "/courses", "/", "/analytics", "/audit-logs", "/students", "/classes", "/reviews"];
  for (const t of targets) {
    const link = page.locator(`nav[aria-label="Admin navigation"] a[href="${t}"]`).first();
    if (!(await link.count())) continue;
    const reqs = []; const onReq = (r) => reqs.push(r.url().replace(base, "").slice(0, 80)); page.on("request", onReq);
    if (dwell) { await link.hover(); await page.waitForTimeout(dwell); }
    const t0 = Date.now();
    await link.click();
    await page.waitForFunction((p) => location.pathname === p, t, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("main h1"), null, { timeout: 30000 });
    const dt = Date.now() - t0;
    page.off("request", onReq);
    out.nav.push({ to: t, ms: dt, requests: reqs.length, dwell });
    console.log(`nav → ${t.padEnd(12)} ${dt}ms (${reqs.length} requests)`);
    await page.waitForTimeout(400);
  }
  state = await ctx.storageState();
  await ctx.close();
}
{
  const ctx = await browser.newContext({ storageState: state, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    await page.tap('button[aria-label="Open navigation"]');
    await page.waitForFunction(() => { const a = document.getElementById("admin-sidebar"); return a && a.getBoundingClientRect().left >= -1; });
    const open = Date.now() - t0;
    const t1 = Date.now();
    await page.tap('button[aria-label="Close navigation"]');
    await page.waitForFunction(() => { const a = document.getElementById("admin-sidebar"); return a && a.getBoundingClientRect().right <= 1; });
    out.drawer.push({ openMs: open, closeMs: Date.now() - t1 });
    await page.waitForTimeout(300);
  }
  console.log("drawer", JSON.stringify(out.drawer));
  await ctx.close();
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
await browser.close();
console.log("wrote", outFile);
