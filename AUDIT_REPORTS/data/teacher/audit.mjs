// Teacher-web browser audit. READ-ONLY against production data: only GET navigation,
// opening modals, typing in search boxes. Credentials come from env (TEACHER_EMAIL, TEACHER_PW);
// nothing secret is written to disk. One browser context per run: login -> audit -> logout.
//
// usage: node audit.mjs <mode> <label>
//   mode = pages | responsive | perf | authz
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.TEACHER_EMAIL;
const PW = process.env.TEACHER_PW;
const mode = process.argv[2] ?? "pages";
const label = process.argv[3] ?? "run";
const SHOTS = join(__dir, "screenshots");
mkdirSync(SHOTS, { recursive: true });
if (!EMAIL || !PW) throw new Error("TEACHER_EMAIL and TEACHER_PW must be set in the environment");

const PAGES = [
  "/teacher/dashboard",
  "/teacher/schedule",
  "/teacher/sessions",
  "/teacher/students",
  "/teacher/chat",
  "/teacher/earnings",
  "/teacher/profile",
  "/teacher/notifications",
  "/teacher/wallet",
];
const VIEWPORTS = [
  [1440, 900],
  [1280, 800],
  [1024, 768],
  [768, 1024],
  [390, 844],
];

const readVitals = (page) => page.evaluate(() => {
  const v = { ...window.__vitals };
  const fcp = performance.getEntriesByName("first-contentful-paint")[0];
  if (fcp) v.fcp = fcp.startTime;
  const lcp = performance.getEntriesByType("largest-contentful-paint");
  if (lcp.length) v.lcp = lcp[lcp.length - 1].startTime;
  return v;
});
const redact = (s) => String(s ?? "").split(PW).join("[REDACTED]");
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);

const INIT = () => {
  window.__vitals = { lcp: 0, cls: 0, fcp: 0, longTasks: 0, longTaskMs: 0, inp: 0 };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__vitals.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.__vitals.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.name === "first-contentful-paint") window.__vitals.fcp = e.startTime;
    }).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        window.__vitals.longTasks++;
        window.__vitals.longTaskMs += e.duration;
      }
    }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__vitals.inp = Math.max(window.__vitals.inp, e.duration);
    }).observe({ type: "event", durationThreshold: 16, buffered: true });
  } catch {}
};

async function newSession(browser, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, baseURL: BASE });
  await context.addInitScript(INIT);
  const res = await context.request.post(`${BASE}/api/auth/login`, {
    data: { email: EMAIL, password: PW, role: "TEACHER" },
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok()) throw new Error(`login failed: ${res.status()}`);
  const page = await context.newPage();
  const log = { console: [], pageErrors: [], requests: [], failed: [] };
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type())) log.console.push({ type: m.type(), text: redact(m.text()).slice(0, 300), url: page.url() });
  });
  page.on("pageerror", (e) => log.pageErrors.push({ text: redact(e.message).slice(0, 300), url: page.url() }));
  page.on("requestfailed", (r) => log.failed.push({ url: r.url(), why: r.failure()?.errorText }));
  page.on("response", async (r) => {
    const u = new URL(r.url());
    if (u.origin !== new URL(BASE).origin) return;
    log.requests.push({ url: u.pathname + u.search, method: r.request().method(), status: r.status(), type: r.request().resourceType(), t: Date.now(), page: new URL(page.url() || BASE).pathname });
  });
  return { context, page, log };
}

async function logout(context, page) {
  // Revoke the Redis session. Use the API (same cookie jar) so we never leave a live session.
  const r = await context.request.post(`${BASE}/api/auth/logout`);
  return r.status();
}

function apiTimings(requests) {
  return requests.filter((r) => r.url.startsWith("/api/"));
}

async function overflowReport(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const off = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.position === "fixed" || cs.visibility === "hidden") continue;
      if (r.right > vw + 1 && !el.closest("[class*=overflow-x-auto],[class*=hide-scrollbar],aside")) {
        off.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} right=${Math.round(r.right)}`);
        if (off.length >= 5) break;
      }
    }
    const small = [];
    for (const el of document.querySelectorAll("a[href],button,input,select,textarea,[role=button]")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      // skip elements inside the closed off-canvas drawer
      if (el.closest("aside") && el.closest("aside").getBoundingClientRect().right <= 0) continue;
      if (r.right <= 0 || r.bottom <= 0) continue;
      if (r.width < 44 || r.height < 44) small.push(`${el.tagName.toLowerCase()}[${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}] ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return { pageOverflowX: doc.scrollWidth > vw + 1, scrollWidth: doc.scrollWidth, innerWidth: vw, offenders: off, smallTargets: small.length, smallSample: small.slice(0, 6) };
  });
}

async function modePages(browser) {
  const { context, page, log } = await newSession(browser);
  const results = [];
  try {
    for (const path of PAGES) {
      const start = log.requests.length;
      const cStart = log.console.length;
      const t0 = Date.now();
      const resp = await page.goto(path, { waitUntil: "networkidle", timeout: 60000 }).catch((e) => ({ err: String(e) }));
      const loadMs = Date.now() - t0;
      await page.waitForTimeout(500);
      const finalUrl = new URL(page.url()).pathname;
      const reqs = log.requests.slice(start);
      const api = apiTimings(reqs);
      const seen = new Map();
      for (const r of api) seen.set(`${r.method} ${r.url}`, (seen.get(`${r.method} ${r.url}`) ?? 0) + 1);
      const dups = [...seen.entries()].filter(([, n]) => n > 1).map(([k, n]) => `${k} x${n}`);
      const info = await page.evaluate(() => ({
        title: document.title,
        h1: [...document.querySelectorAll("h1")].map((h) => h.textContent?.trim().slice(0, 60)),
        links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).filter((h) => h && h.startsWith("/")),
        buttons: document.querySelectorAll("button").length,
        disabledButtons: document.querySelectorAll("button:disabled").length,
        bodyText: document.body.innerText.slice(0, 220).replace(/\s+/g, " "),
        vitals: null,
      }));
      info.vitals = await readVitals(page);
      const errs = log.console.slice(cStart);
      const bad = reqs.filter((r) => r.status >= 400);
      const entry = {
        path, finalUrl, status: resp?.status?.() ?? null, loadMs, apiCalls: api.length, totalRequests: reqs.length,
        duplicateApi: dups, badResponses: bad.map((b) => `${b.method} ${b.url} ${b.status}`),
        consoleErrors: errs, h1: info.h1, buttons: info.buttons, vitals: info.vitals, bodyHead: info.bodyText,
        links: [...new Set(info.links)],
      };
      if (errs.length || bad.length || finalUrl !== path) {
        await page.screenshot({ path: join(SHOTS, `${path.replace(/\W+/g, "_")}-issue.png`) });
      }
      results.push(entry);
    }
    // dead-link check: every distinct internal link found on teacher pages, status via request API
    const links = [...new Set(results.flatMap((r) => r.links))].filter((l) => !l.startsWith("/_next") && !l.includes("["));
    const linkStatus = {};
    for (const l of links) {
      const r = await context.request.get(`${BASE}${l}`, { maxRedirects: 0 }).catch((e) => ({ status: () => `ERR ${e.message}` }));
      linkStatus[l] = r.status();
    }
    // interactive: command palette, theme toggle, mobile drawer, filters
    const interactions = [];
    await page.goto("/teacher/dashboard", { waitUntil: "networkidle" });
    const step = async (name, fn) => {
      try { interactions.push({ name, result: await fn() ?? "ok" }); } catch (e) { interactions.push({ name, result: "FAIL " + String(e.message).slice(0, 120) }); }
    };
    await step("palette opens with Ctrl+K", async () => { await page.keyboard.press("Control+k"); await page.waitForSelector("[role=dialog], [cmdk-root], input[placeholder*=Search i]", { timeout: 3000 }); });
    await step("palette closes with Escape", async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(300); });
    await step("theme toggle", async () => { const b = page.getByRole("button", { name: /switch to (dark|light) theme/i }); const before = await page.evaluate(() => document.documentElement.dataset.theme); await b.click(); const after = await page.evaluate(() => document.documentElement.dataset.theme); await b.click(); return `${before}->${after}`; });
    await step("refresh dashboard button", async () => { const before = log.requests.length; await page.getByRole("button", { name: "Refresh dashboard" }).click(); await page.waitForTimeout(1500); return `new requests: ${log.requests.slice(before).filter(r=>r.url.startsWith('/api/')).length}`; });
    await step("students search + level filter", async () => { await page.goto("/teacher/students", { waitUntil: "networkidle" }); const inp = page.getByPlaceholder(/search students/i); await inp.fill("zzzz-no-match"); const txt = await page.locator("main").innerText(); await inp.fill(""); return /No matches found|No students yet/.test(txt) ? "empty-state shown" : "no empty state"; });
    await step("sessions filters", async () => { await page.goto("/teacher/sessions", { waitUntil: "networkidle" }); return (await page.locator("main button").allInnerTexts()).map(s=>s.trim()).filter(Boolean).slice(0,12).join(" | "); });
    await step("schedule week nav (prev/next/today)", async () => { await page.goto("/teacher/schedule", { waitUntil: "networkidle" }); const before = log.requests.filter(r=>r.url.startsWith('/api/teachers/schedule')).length; const nxt = page.getByRole("button", { name: /next/i }).first(); await nxt.click(); await page.waitForTimeout(1200); const after = log.requests.filter(r=>r.url.startsWith('/api/teachers/schedule')).length; return `schedule API calls on next-week: ${after - before}`; });
    await step("earnings tabs", async () => { await page.goto("/teacher/earnings", { waitUntil: "networkidle" }); return (await page.locator("main [role=tab], main button").allInnerTexts()).map(s=>s.trim()).filter(Boolean).slice(0,15).join(" | "); });
    await step("notifications page controls", async () => { await page.goto("/teacher/notifications", { waitUntil: "networkidle" }); return (await page.locator("main button").allInnerTexts()).map(s=>s.trim()).filter(Boolean).slice(0,10).join(" | "); });
    await step("profile edit mode opens (no save)", async () => { await page.goto("/teacher/profile", { waitUntil: "networkidle" }); const btn = page.getByRole("button", { name: /edit/i }).first(); if (await btn.count()) { await btn.click(); await page.waitForTimeout(400); return "edit mode opened, not saved"; } return "no edit button"; });
    await step("chat thread list", async () => { await page.goto("/teacher/chat", { waitUntil: "networkidle" }); return (await page.locator("main").innerText()).replace(/\s+/g," ").slice(0,160); });
    writeFileSync(join(__dir, `pages-${label}.json`), JSON.stringify({ base: BASE, label, results, linkStatus, interactions, failedRequests: log.failed }, null, 2));
  } finally {
    const s = await logout(context, page);
    console.log("logout status", s);
    await context.close();
  }
}

async function modeResponsive(browser) {
  const { context, page } = await newSession(browser);
  const out = [];
  try {
    for (const path of PAGES.filter((p) => p !== "/teacher/wallet")) {
      for (const [w, h] of VIEWPORTS) {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(path, { waitUntil: "networkidle", timeout: 60000 });
        await page.waitForTimeout(400);
        const rep = await overflowReport(page);
        const drawer = w < 1024 ? await page.getByRole("button", { name: "Open navigation menu" }).count() : null;
        out.push({ path, w, h, ...rep, drawerButton: drawer });
        if (rep.pageOverflowX || rep.offenders.length) await page.screenshot({ path: join(SHOTS, `resp-${path.replace(/\W+/g, "_")}-${w}.png`) });
      }
    }
    // mobile drawer + modal checks
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/teacher/dashboard", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.waitForTimeout(400);
    const drawerVisible = await page.locator("aside").evaluate((e) => e.getBoundingClientRect().left >= 0);
    await page.screenshot({ path: join(SHOTS, "resp-drawer-390.png") });
    // keyboard: focus order smoke test — tab 12 times and record focused element labels
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/teacher/dashboard", { waitUntil: "networkidle" });
    const focus = [];
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Tab");
      focus.push(await page.evaluate(() => { const e = document.activeElement; return `${e?.tagName?.toLowerCase()}:${(e?.getAttribute?.("aria-label") || e?.textContent || "").trim().slice(0, 26)}`; }));
    }
    writeFileSync(join(__dir, `responsive-${label}.json`), JSON.stringify({ base: BASE, out, drawerVisible, focus }, null, 2));
  } finally {
    console.log("logout status", await logout(context, page));
    await context.close();
  }
}

async function modePerf(browser) {
  const runs = Number(process.env.RUNS ?? 3);
  const results = [];
  for (let i = 0; i < runs; i++) {
    const { context, page, log } = await newSession(browser);
    try {
      const run = { run: i + 1 };
      // Cold dashboard load (cache empty, fresh document)
      let s = log.requests.length;
      let t0 = Date.now();
      await page.goto("/teacher/dashboard", { waitUntil: "networkidle", timeout: 90000 });
      run.dashboardLoadMs = Date.now() - t0;
      await page.waitForSelector("h1", { timeout: 20000 }).catch(() => {});
      run.dashboardVitals = await readVitals(page);
      const reqs = log.requests.slice(s);
      run.dashboardRequests = reqs.length;
      run.dashboardApi = reqs.filter((r) => r.url.startsWith("/api/")).map((r) => `${r.method} ${r.url.split("?")[0]} ${r.status}`);
      const seen = new Map();
      for (const r of run.dashboardApi) seen.set(r, (seen.get(r) ?? 0) + 1);
      run.dashboardDuplicateApi = [...seen.entries()].filter(([, n]) => n > 1).length;
      const res = await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.name.includes("/_next/static/") && e.name.endsWith(".js")).map((e) => ({ n: e.name.split("/").pop(), enc: e.encodedBodySize, dec: e.decodedBodySize })));
      run.jsChunks = res.length;
      run.jsEncodedKB = Math.round(res.reduce((a, e) => a + e.enc, 0) / 1024);
      run.jsDecodedKB = Math.round(res.reduce((a, e) => a + e.dec, 0) / 1024);
      const nav = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { ttfb: n.responseStart, domContentLoaded: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
      run.navTiming = nav;
      // sidebar navigation timing: click link, wait for h1 of target + network idle
      const seq = [["Schedule", "/teacher/schedule"], ["Sessions", "/teacher/sessions"], ["Students", "/teacher/students"], ["Earnings", "/teacher/earnings"], ["Dashboard", "/teacher/dashboard"], ["Students", "/teacher/students"]];
      run.nav = [];
      const visited = new Set(["/teacher/dashboard"]);
      for (const [name, href] of seq) {
        const before = log.requests.length;
        const t = Date.now();
        await page.locator(`nav[aria-label="Main navigation"] a[href="${href}"]`).click();
        await page.waitForURL(`**${href}`, { timeout: 30000 });
        const urlMs = Date.now() - t;
        await page.waitForLoadState("networkidle");
        // visible content: wait until no aria-busy skeleton
        await page.waitForFunction(() => !document.querySelector("[aria-busy=true]"), null, { timeout: 30000 }).catch(() => {});
        const totalMs = Date.now() - t;
        const newReqs = log.requests.slice(before);
        run.nav.push({ to: href, revisit: visited.has(href), urlChangeMs: urlMs, settledMs: totalMs, apiCalls: newReqs.filter((r) => r.url.startsWith("/api/")).length, rscCalls: newReqs.filter((r) => r.url.includes("_rsc=")).length, api: newReqs.filter((r) => r.url.startsWith("/api/")).map((r) => `${r.url.split("?")[0]} ${r.status}`) });
        visited.add(href);
      }
      // API timing: server response time for each endpoint (warm), 3 samples via the context's cookies
      run.api = {};
      for (const ep of ["/api/auth/me", "/api/teachers/dashboard", "/api/teachers/students", "/api/teachers/schedule", "/api/teachers/earnings", "/api/teachers/wallet?limit=20", "/api/teachers/notifications/unread-count", "/api/teachers/notifications", "/api/teachers/profile", "/api/teachers/chat"]) {
        const ms = [];
        let status = 0, bytes = 0;
        for (let k = 0; k < 3; k++) {
          const t = Date.now();
          const r = await context.request.get(`${BASE}${ep}`);
          ms.push(Date.now() - t);
          status = r.status();
          bytes = (await r.body()).length;
        }
        run.api[ep] = { status, ms, bytes };
      }
      results.push(run);
    } finally {
      console.log("run", i + 1, "logout status", await logout(context, page));
      await context.close();
    }
  }
  const summary = {
    dashboardLoadMs: median(results.map((r) => r.dashboardLoadMs)),
    fcp: median(results.map((r) => r.dashboardVitals.fcp)),
    lcp: median(results.map((r) => r.dashboardVitals.lcp)),
    cls: median(results.map((r) => r.dashboardVitals.cls)),
    inp: median(results.map((r) => r.dashboardVitals.inp)),
    longTaskMs: median(results.map((r) => r.dashboardVitals.longTaskMs)),
    jsEncodedKB: median(results.map((r) => r.jsEncodedKB)),
    jsDecodedKB: median(results.map((r) => r.jsDecodedKB)),
    jsChunks: median(results.map((r) => r.jsChunks)),
    dashboardRequests: median(results.map((r) => r.dashboardRequests)),
    dashboardDuplicateApi: median(results.map((r) => r.dashboardDuplicateApi)),
  };
  writeFileSync(join(__dir, `perf-${label}.json`), JSON.stringify({ base: BASE, label, node: process.version, runs: results, summary }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

async function modeAuthz(browser) {
  // GET-only probes with the teacher cookie. Expect 401/403/redirect for admin/student-only surfaces.
  const { context, page } = await newSession(browser);
  const probes = [
    "/api/admin/teachers", "/api/admin/teachers/00000000-0000-0000-0000-000000000001", "/api/admins/me",
    "/api/students/dashboard", "/api/students/me", "/api/students/classes", "/api/students/wallet", "/api/students/notifications",
    "/api/students/profile", "/api/students/discover", "/api/students/chat", "/api/students/recordings",
    "/api/students/teacher/00000000-0000-0000-0000-000000000001",
    "/api/teachers/chat/00000000-0000-0000-0000-000000000001", "/api/teachers/chat/ffffffff-ffff-4fff-8fff-ffffffffffff",
    "/api/invoices/00000000-0000-0000-0000-000000000001/download", "/api/invoices",
    "/api/live/00000000-0000-0000-0000-000000000001/status",
    "/api/monitoring", "/api/health", "/api/cron/reconcile-payments", "/api/cron/reconcile-sessions",
    "/admin/dashboard", "/student/dashboard", "/student/wallet", "/session/00000000-0000-0000-0000-000000000001",
    "/live/00000000-0000-0000-0000-000000000001",
  ];
  const out = [];
  try {
    for (const p of probes) {
      const r = await context.request.get(`${BASE}${p}`, { maxRedirects: 0 }).catch((e) => ({ status: () => 0, headers: () => ({}), text: async () => String(e) }));
      let snippet = "";
      try { snippet = redact((await r.text()).slice(0, 110)).replace(/\s+/g, " "); } catch {}
      out.push({ path: p, status: r.status(), location: r.headers()["location"] ?? null, snippet });
    }
    // Unauthenticated baseline for same API set
    const anon = await browser.newContext({ baseURL: BASE });
    const anonOut = [];
    for (const p of probes.filter((x) => x.startsWith("/api/teachers") || x.startsWith("/api/admin"))) {
      const r = await anon.request.get(`${BASE}${p}`, { maxRedirects: 0 });
      anonOut.push({ path: p, status: r.status() });
    }
    await anon.close();
    writeFileSync(join(__dir, `authz-${label}.json`), JSON.stringify({ base: BASE, out, anonOut }, null, 2));
  } finally {
    console.log("logout status", await logout(context, page));
    await context.close();
  }
}

const browser = await chromium.launch({ headless: true });
try {
  if (mode === "pages") await modePages(browser);
  else if (mode === "responsive") await modeResponsive(browser);
  else if (mode === "perf") await modePerf(browser);
  else if (mode === "authz") await modeAuthz(browser);
  else throw new Error("unknown mode " + mode);
} finally {
  await browser.close();
}
