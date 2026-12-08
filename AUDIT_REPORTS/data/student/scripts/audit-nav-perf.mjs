// Student-web performance baseline + sidebar navigation audit (one login, one logout).
// Usage: STUDENT_EMAIL=... STUDENT_PW=... node AUDIT_REPORTS/data/student/scripts/audit-nav-perf.mjs [tag] [runs]
import { BASE, launch, login, logout, capture, apiOnly, duplicates, dismissCookies, VITALS_INIT, median, save } from "./lib.mjs";

const tag = process.argv[2] ?? "before";
const RUNS = Number(process.argv[3] ?? 3);
const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(VITALS_INIT);
const { page: loginPage, loginMs } = await login(context);
await loginPage.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
const state = await context.storageState(); // in-memory only; never written to disk
const out = { tag, runs: RUNS, loginMs, cold: [], warmReload: [], nav: [], conditions: { build: "next start (production)", viewport: "1440x900", db: "production Supabase connection_limit=1" } };

const vitals = (page) => page.evaluate(() => {
  const v = window.__vitals; const nav = performance.getEntriesByType("navigation")[0];
  const res = performance.getEntriesByType("resource");
  const js = res.filter((r) => r.name.endsWith(".js") || r.initiatorType === "script");
  return {
    ttfb: Math.round(nav.responseStart), dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd),
    fcp: Math.round(v.fcp), lcp: Math.round(v.lcp), cls: +v.cls.toFixed(4), tbt: Math.round(v.tbt),
    jsTransferKB: Math.round(js.reduce((a, r) => a + (r.transferSize || 0), 0) / 1024),
    jsDecodedKB: Math.round(js.reduce((a, r) => a + (r.decodedBodySize || 0), 0) / 1024),
    resources: res.length,
  };
});

// ---- 1. Cold dashboard loads: fresh context (empty HTTP + JS cache) each run, session cookie reused ----
for (let i = 0; i < RUNS; i++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state });
  await ctx.addInitScript(VITALS_INIT);
  const p = await ctx.newPage();
  const log = capture(p);
  const t = Date.now();
  await p.goto(`${BASE}/dashboard`, { waitUntil: "load", timeout: 90000 });
  await dismissCookies(p);
  // Dashboard "ready" = greeting heading visible (data rendered, skeleton gone).
  await p.locator("main h1").first().waitFor({ timeout: 30000 }).catch(() => {});
  const readyMs = Date.now() - t;
  await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(800);
  const api = apiOnly(log);
  out.cold.push({ readyMs, ...(await vitals(p)), apiRequests: api.length, totalRequests: log.requests.length, duplicates: duplicates(api), api: api.map((r) => `${r.method} ${r.url} ${r.status} ${r.ms}ms`), console: log.console.length + log.pageErrors.length });
  await ctx.close();
}

// ---- 2. Warm reload of /dashboard (JS cached, same context) ----
for (let i = 0; i < RUNS; i++) {
  const p = await context.newPage();
  const log = capture(p);
  const t = Date.now();
  await p.goto(`${BASE}/dashboard`, { waitUntil: "load" });
  await p.locator("main h1").first().waitFor({ timeout: 30000 }).catch(() => {});
  const readyMs = Date.now() - t;
  await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const api = apiOnly(log);
  out.warmReload.push({ readyMs, ...(await vitals(p)), apiRequests: api.length, duplicates: duplicates(api).length });
  await p.close();
}

// ---- 3. Sidebar navigation: first visit and revisit, layout persistence, skeleton flashes ----
const NAV = [["Find Teacher", "/discover"], ["My Classes", "/classes"], ["Recordings", "/recordings"], ["Chat", "/chat"], ["Wallet", "/wallet"], ["Profile", "/profile"], ["Support", "/support"], ["Dashboard", "/dashboard"]];
const p = await context.newPage();
const nlog = capture(p);
await p.goto(`${BASE}/dashboard`, { waitUntil: "load" });
await p.locator("main h1").first().waitFor({ timeout: 30000 }).catch(() => {});
await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
await p.evaluate(() => {
  window.__marker = document.querySelector("aside");
  window.__skel = 0; window.__flashes = [];
  new MutationObserver(() => {
    const main = document.querySelector("main");
    if (main && main.querySelector("[aria-busy=true], .animate-pulse")) window.__skel++;
  }).observe(document.body, { childList: true, subtree: true });
});

async function clickNav(label, href, pass) {
  const before = nlog.requests.length;
  await p.evaluate(() => { window.__skel = 0; });
  const t = Date.now();
  await p.locator(`aside a[href="${href}"]`).first().click();
  await p.waitForURL((u) => u.pathname === href, { timeout: 30000 });
  // content ready: main has a heading or visible text and no loading skeleton
  await p.waitForFunction(() => {
    const m = document.querySelector("main");
    return !!m && !m.querySelector("[aria-busy=true], .animate-pulse") && m.innerText.trim().length > 40;
  }, { timeout: 30000 }).catch(() => {});
  const ms = Date.now() - t;
  await p.waitForTimeout(700);
  const reqs = nlog.requests.slice(before);
  const api = apiOnly({ requests: reqs });
  const persisted = await p.evaluate(() => window.__marker === document.querySelector("aside") && document.contains(window.__marker));
  const skel = await p.evaluate(() => window.__skel);
  out.nav.push({ pass, to: href, label, readyMs: ms, apiRequests: api.length, api: api.map((r) => `${r.method} ${r.url} ${r.status} ${r.ms}ms`), rsc: reqs.filter((r) => /_rsc=/.test(r.url)).length, js: reqs.filter((r) => r.type === "script").length, sidebarPersisted: persisted, skeletonMutations: skel, duplicates: duplicates(api).length });
}
for (const [l, h] of NAV) await clickNav(l, h, "first");
for (const [l, h] of NAV) await clickNav(l, h, "revisit");
await p.close();

// ---- aggregate ----
const med = (arr, k) => median(arr.map((x) => x[k]));
out.summary = {
  cold: { n: out.cold.length, readyMs: med(out.cold, "readyMs"), fcp: med(out.cold, "fcp"), lcp: med(out.cold, "lcp"), cls: med(out.cold, "cls"), tbt: med(out.cold, "tbt"), ttfb: med(out.cold, "ttfb"), jsTransferKB: med(out.cold, "jsTransferKB"), jsDecodedKB: med(out.cold, "jsDecodedKB"), apiRequests: med(out.cold, "apiRequests"), totalRequests: med(out.cold, "totalRequests") },
  warmReload: { readyMs: med(out.warmReload, "readyMs"), lcp: med(out.warmReload, "lcp"), apiRequests: med(out.warmReload, "apiRequests") },
  navFirstMedianMs: median(out.nav.filter((n) => n.pass === "first").map((n) => n.readyMs)),
  navRevisitMedianMs: median(out.nav.filter((n) => n.pass === "revisit").map((n) => n.readyMs)),
  navFirstApi: out.nav.filter((n) => n.pass === "first").reduce((a, n) => a + n.apiRequests, 0),
  navRevisitApi: out.nav.filter((n) => n.pass === "revisit").reduce((a, n) => a + n.apiRequests, 0),
};
out.sessionClosed = await logout(loginPage);
await browser.close();
save(`perf-nav-${tag}.json`, out);
console.log(JSON.stringify({ summary: out.summary, nav: out.nav.map((n) => [n.pass, n.to, n.readyMs, n.apiRequests, n.sidebarPersisted, n.skeletonMutations]), cold: out.cold.map((c) => [c.readyMs, c.lcp, c.fcp, c.apiRequests, c.jsTransferKB]), loggedOut: out.sessionClosed }, null, 1));
