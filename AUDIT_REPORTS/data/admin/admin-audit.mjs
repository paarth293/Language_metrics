// READ-ONLY admin browser audit. One browser context: login -> crawl -> nav -> responsive -> logout -> verify revoked.
//   ADMIN_AUDIT_EMAIL / ADMIN_AUDIT_PASSWORD from env (never written to disk).
//   node admin-audit.mjs <outJson> [--only login,crawl,nav,resp,authz]
// It never clicks a mutating control: only links, tabs, search inputs, pagination, modal openers, sign out.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const require = createRequire("C:/Users/PRIYANSHU/Language_metrics/apps/admin-panel/package.json");
const { chromium } = require("@playwright/test");

const base = process.env.ADMIN_URL ?? "http://localhost:3001";
const email = process.env.ADMIN_AUDIT_EMAIL;
const password = process.env.ADMIN_AUDIT_PASSWORD;
const outFile = process.argv[2];
const onlyArg = process.argv.indexOf("--only");
const only = onlyArg > -1 ? process.argv[onlyArg + 1].split(",") : ["authz", "crawl", "nav", "resp"];
const shotDir = path.join(path.dirname(outFile), "screenshots");
fs.mkdirSync(shotDir, { recursive: true });
if (!email || !password) { console.error("need ADMIN_AUDIT_EMAIL/ADMIN_AUDIT_PASSWORD"); process.exit(2); }

const ROUTES = ["/", "/analytics", "/students", "/teachers", "/teachers?filter=pending", "/teachers?filter=suspended", "/admin-users", "/languages", "/courses", "/classes",
  "/classes?filter=all", "/classes?filter=completed", "/payments", "/invoices", "/payouts", "/payouts?filter=all", "/complaints", "/complaints?filter=resolved", "/reviews", "/recordings",
  "/coupons", "/notifications", "/live", "/security", "/settings", "/settings/change-password", "/legal", "/audit-logs", "/__does-not-exist__"];
const out = { env: { server: base, note: "local machine, production build, remote production DB, read-only" }, authz: {}, cookies: [], crawl: [], nav: [], resp: [], search: [], logout: {} };
const save = () => fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
const slug = (s) => s.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "root";
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

// ---------- unauthenticated ----------
if (only.includes("authz")) {
  const unauth = [];
  for (const r of ROUTES.filter((x) => !x.includes("?"))) {
    const res = await fetch(base + r, { redirect: "manual" });
    unauth.push({ route: r, status: res.status, location: res.headers.get("location") });
  }
  const apis = [
    ["GET", "/api/admin/live/rooms"], ["GET", "/api/admin/live/costs"], ["GET", "/api/admin/live/review"],
    ["POST", "/api/admin/invoices/sync"], ["POST", "/api/admin/payments/x/refund"], ["POST", "/api/admin/payments/x/invoice"],
    ["POST", "/api/admin/users/x/coins"], ["PATCH", "/api/payouts/x"], ["PATCH", "/api/teachers/x"], ["POST", "/api/teachers/x/status"],
    ["GET", "/api/admin/invoices/x/download"], ["POST", "/api/admin/invoices/x/resend"], ["POST", "/api/admin/live/rooms/x/end"], ["POST", "/api/admin/live/rooms/x/kick"],
    ["GET", "/api/health"], ["POST", "/api/auth/refresh"], ["POST", "/api/auth/logout"],
  ];
  const apiRes = [];
  for (const [m, u] of apis) {
    const res = await fetch(base + u, { method: m, redirect: "manual", headers: m === "GET" ? {} : { "content-type": "application/json" }, body: m === "GET" ? undefined : "{}" });
    apiRes.push({ method: m, url: u, status: res.status });
  }
  const hdr = await fetch(base + "/login");
  out.authz = { unauthPages: unauth, unauthApis: apiRes, securityHeaders: Object.fromEntries(["strict-transport-security", "x-frame-options", "x-content-type-options", "content-security-policy", "referrer-policy", "permissions-policy"].map((h) => [h, hdr.headers.get(h) ? "present" : "MISSING"])) };
  save();
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
let current = { route: "", console: [], pageErrors: [], failed: [], reqs: [] };
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) current.console.push(`${m.type()}: ${m.text().slice(0, 200)}`); });
page.on("pageerror", (e) => current.pageErrors.push(String(e).slice(0, 200)));
page.on("requestfailed", (r) => current.failed.push(`${r.method()} ${r.url().replace(base, "")} ${r.failure()?.errorText}`));
page.on("response", (r) => { const rq = r.request(); const t = rq.timing(); current.reqs.push({ m: rq.method(), u: r.url().replace(base, "").slice(0, 120), s: r.status(), ms: t.responseEnd > 0 ? Math.round(t.responseEnd) : null, type: rq.resourceType() }); });
const reset = (route) => { current = { route, console: [], pageErrors: [], failed: [], reqs: [] }; };

// ---------- login ----------
{
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.fill("#admin-email", email);
  await page.fill("#admin-password", password);
  const t0 = Date.now();
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 }).catch(() => {});
  out.login = { finalPath: new URL(page.url()).pathname, ms: Date.now() - t0, totpPrompt: await page.locator("#admin-totp").isVisible().catch(() => false) };
  if (out.login.finalPath.startsWith("/login")) { out.login.alerts = await page.locator("[role=alert]").allInnerTexts().catch(() => []); save(); await browser.close(); console.log("LOGIN FAILED", JSON.stringify(out.login)); process.exit(1); }
  out.cookies = (await ctx.cookies()).map((c) => ({ name: c.name, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite, path: c.path, expiresInSec: c.expires > 0 ? Math.round(c.expires - Date.now() / 1000) : "session" }));
  save();
  console.log("login ok", JSON.stringify(out.login));
}
const refreshCookie = (await ctx.cookies()).find((c) => c.name === "lm_admin_refresh_token")?.value;

async function inspect(route, vpTag = "") {
  reset(route);
  const t0 = Date.now();
  let status = null;
  try {
    const resp = await page.goto(base + route, { waitUntil: "load", timeout: 90000 });
    status = resp?.status() ?? null;
    await page.waitForTimeout(1200);
  } catch (e) { current.pageErrors.push("nav: " + e.message.split("\n")[0]); }
  const loadMs = Date.now() - t0;
  const info = await page.evaluate(() => {
    const h1 = document.querySelector("main h1, h1")?.textContent?.trim() ?? null;
    const doc = document.documentElement;
    const main = document.querySelector("main");
    const buttons = [...document.querySelectorAll("main button")].map((b) => ({ t: (b.textContent || b.getAttribute("aria-label") || "").trim().slice(0, 40), disabled: b.disabled, type: b.type, inForm: !!b.closest("form") }));
    const deadLinks = [...document.querySelectorAll("a")].filter((a) => { const h = a.getAttribute("href"); return !h || h === "#" || h.startsWith("javascript:"); }).map((a) => (a.textContent || "").trim().slice(0, 40));
    const wide = [...document.querySelectorAll("main *")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > window.innerWidth + 1 && r.width > 0 && getComputedStyle(e).position !== "fixed" && !e.closest(".overflow-x-auto, .overflow-auto, table"); }).slice(0, 3).map((e) => e.tagName + "." + String(e.className).slice(0, 50));
    const small = [...document.querySelectorAll("a,button,input,select")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 24 || r.height < 24) && !e.classList.contains("sr-only") && getComputedStyle(e).visibility !== "hidden"; }).length;
    const unlabelled = [...document.querySelectorAll("main input:not([type=hidden]), main select, main textarea")].filter((e) => !e.getAttribute("aria-label") && !e.id?.length && !e.closest("label")).length;
    const unlabelled2 = [...document.querySelectorAll("main input:not([type=hidden]), main select, main textarea")].filter((e) => { if (e.getAttribute("aria-label") || e.closest("label")) return false; return !(e.id && document.querySelector(`label[for="${e.id}"]`)); }).length;
    const tableRows = document.querySelectorAll("main tbody tr").length;
    return { h1, scrollOverflowX: Math.max(0, doc.scrollWidth - window.innerWidth), mainOverflowX: main ? Math.max(0, main.scrollWidth - main.clientWidth) : 0, buttons, deadLinks, wide, small, unlabelled: unlabelled2, tableRows, title: document.title, bodyText: document.body.innerText.slice(0, 120000) };
  });
  const bad = /Unhandled|Application error|Internal Server Error|NaN|undefined|\[object Object\]/.test(info.bodyText);
  const counts = {}; for (const r of current.reqs) { const k = `${r.m} ${r.u.replace(/\?.*$/, "")}`; counts[k] = (counts[k] || 0) + 1; }
  const dups = Object.entries(counts).filter(([, c]) => c > 1).map(([k, c]) => `${k} x${c}`);
  const rec = { route, vp: vpTag, status, finalUrl: page.url().replace(base, ""), loadMs, h1: info.h1, title: info.title, requests: current.reqs.length, nonStatic: current.reqs.filter((r) => !/^\/_next\/static|\.(png|ico|woff2?|css|svg)/.test(r.u)).length, dups, failed: current.failed, console: current.console.slice(0, 5), pageErrors: current.pageErrors, badText: bad ? (info.bodyText.match(/NaN|undefined|\[object Object\]|Application error|Internal Server Error/g) || []).slice(0, 3) : [], scrollOverflowX: info.scrollOverflowX, mainOverflowX: info.mainOverflowX, wide: info.wide, smallTargets: info.small, unlabelled: info.unlabelled, deadLinks: info.deadLinks, buttons: info.buttons.slice(0, 25), tableRows: info.tableRows, http4xx5xx: current.reqs.filter((r) => r.s >= 400).map((r) => `${r.s} ${r.m} ${r.u}`) };
  const fail = rec.pageErrors.length || rec.failed.length || rec.console.length || (rec.status && rec.status >= 400 && route !== "/__does-not-exist__") || rec.badText.length || rec.http4xx5xx.length;
  if (fail) await page.screenshot({ path: path.join(shotDir, `${slug(route)}${vpTag ? "_" + vpTag : ""}.png`) }).catch(() => {});
  return rec;
}

// ---------- crawl ----------
if (only.includes("crawl")) {
  for (const r of ROUTES) {
    const rec = await inspect(r);
    out.crawl.push(rec); save();
    console.log(`${r.padEnd(34)} ${rec.status} ${String(rec.loadMs).padStart(5)}ms req ${String(rec.requests).padStart(3)} dup ${rec.dups.length} h1="${rec.h1}"${rec.console.length ? " CONSOLE" : ""}${rec.pageErrors.length ? " PAGEERR" : ""}`);
  }
  // detail pages: discover first read-only link on list pages
  for (const [list, pattern] of [["/students", "/students/"], ["/teachers", "/teachers/"], ["/teachers?filter=pending", "/teachers/"], ["/payments", "/payments/"], ["/classes?filter=all", "/classes/"], ["/complaints?filter=all", "/complaints/"]]) {
    await page.goto(base + list, { waitUntil: "load" });
    const href = await page.locator(`main a[href^="${pattern}"]`).first().getAttribute("href").catch(() => null);
    if (!href) { out.crawl.push({ route: list + " -> detail", note: "no rows to open" }); continue; }
    const rec = await inspect(href);
    rec.route = `${pattern}[id] (from ${list})`; rec.actualHref = "[redacted-id]";
    out.crawl.push(rec); save();
    console.log(`${rec.route.padEnd(40)} ${rec.status} ${rec.loadMs}ms req ${rec.requests} h1="${rec.h1}"`);
  }
  // search / pagination behaviour (read-only)
  for (const route of ["/students", "/teachers", "/payments"]) {
    reset(route);
    await page.goto(base + route, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const initialReqs = current.reqs.filter((r) => r.type === "fetch" || r.type === "document" || /_rsc=/.test(r.u)).map((r) => `${r.m} ${r.u}`);
    const rec = { route, loadRscFetches: initialReqs };
    const input = page.locator('input[type="search"]').first();
    if (await input.count()) {
      current.reqs.length = 0;
      await input.type("a", { delay: 120 }); await input.type("n", { delay: 120 }); await input.type("i", { delay: 120 });
      await page.waitForTimeout(2500);
      rec.afterTypingRequests = current.reqs.filter((r) => /_rsc=|\?q=/.test(r.u)).map((r) => `${r.m} ${r.u} ${r.s}`);
      rec.urlAfter = page.url().replace(base, "");
      rec.rowsAfter = await page.locator("main tbody tr").count();
      await input.fill(""); await page.waitForTimeout(1500);
    }
    const next = page.locator('a[aria-label="Next page"]').first();
    if (await next.count()) { const t0 = Date.now(); await next.click(); await page.waitForURL(/page=2/, { timeout: 20000 }).catch(() => {}); rec.nextPageMs = Date.now() - t0; rec.urlPage2 = page.url().replace(base, ""); }
    else rec.pagination = "single page of results (no Next control)";
    out.search.push(rec); save();
  }
  // invalid pagination input (read-only GET)
  for (const r of ["/students?page=abc", "/students?page=99999", "/teachers?page=-3", "/payments?page=0"]) {
    const rec = await inspect(r); out.crawl.push({ ...rec, route: r, kind: "bad-pagination-input" }); save();
    console.log(`${r.padEnd(34)} ${rec.status} h1="${rec.h1}" err=${rec.pageErrors.length} bad=${rec.badText}`);
  }
}

// ---------- sidebar navigation ----------
if (only.includes("nav")) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + "/", { waitUntil: "load" }); await page.waitForTimeout(1500);
  const sidebarLinks = await page.locator('nav[aria-label="Admin navigation"] a').evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href"), text: a.textContent.trim(), current: a.getAttribute("aria-current") })));
  out.sidebarLinks = sidebarLinks;
  // is the shell persistent? tag the sidebar element and check it survives navigation
  await page.evaluate(() => { document.getElementById("admin-sidebar").dataset.persist = "1"; });
  const seq = ["/students", "/teachers", "/students", "/payments", "/", "/analytics", "/students", "/classes", "/reviews", "/students"];
  const seen = new Set();
  for (const t of seq) {
    const link = page.locator(`nav[aria-label="Admin navigation"] a[href="${t}"]`).first();
    if (!(await link.count())) { out.nav.push({ to: t, error: "no sidebar link" }); continue; }
    reset(t);
    const t0 = Date.now();
    await link.click();
    await page.waitForFunction((p) => location.pathname === p, t, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("main h1"), null, { timeout: 30000 });
    const ms = Date.now() - t0;
    await page.waitForTimeout(500);
    const persist = await page.evaluate(() => document.getElementById("admin-sidebar")?.dataset.persist === "1");
    const active = await page.locator(`nav[aria-label="Admin navigation"] a[href="${t}"]`).first().getAttribute("aria-current");
    const skeleton = current.reqs.length;
    out.nav.push({ to: t, ms, revisit: seen.has(t), requests: skeleton, rscRequests: current.reqs.filter((r) => /_rsc=/.test(r.u)).length, sidebarPersisted: persist, activeState: active });
    seen.add(t);
    console.log(`nav -> ${t.padEnd(12)} ${ms}ms revisit=${seen.size && out.nav.at(-1).revisit} req=${skeleton} persist=${persist} aria-current=${active}`);
  }
  // browser back/forward
  reset("back");
  const tb = Date.now(); await page.goBack(); await page.waitForFunction(() => document.querySelector("main h1")); out.navBackMs = Date.now() - tb;
  save();
}

// ---------- responsive ----------
if (only.includes("resp")) {
  const vps = [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844]];
  const respRoutes = ["/", "/analytics", "/students", "/teachers", "/admin-users", "/languages", "/courses", "/classes", "/payments", "/invoices", "/payouts", "/complaints", "/reviews", "/recordings", "/coupons", "/notifications", "/live", "/security", "/settings", "/legal", "/audit-logs"];
  for (const [w, h] of vps) {
    await page.setViewportSize({ width: w, height: h });
    for (const r of respRoutes) {
      const rec = await inspect(r, `${w}x${h}`);
      out.resp.push({ vp: `${w}x${h}`, route: r, scrollOverflowX: rec.scrollOverflowX, mainOverflowX: rec.mainOverflowX, wide: rec.wide, smallTargets: rec.smallTargets, unlabelled: rec.unlabelled, h1: rec.h1, console: rec.console.length });
      if (rec.mainOverflowX > 1 || rec.wide.length) await page.screenshot({ path: path.join(shotDir, `resp_${slug(r)}_${w}.png`) }).catch(() => {});
    }
    // drawer + keyboard on small viewports
    if (w < 1024) {
      await page.goto(base + "/", { waitUntil: "load" });
      const openBtn = page.locator('button[aria-label="Open navigation"]');
      await openBtn.click(); await page.waitForTimeout(400);
      const open = await page.evaluate(() => document.getElementById("admin-sidebar").getBoundingClientRect().left >= -1);
      await page.keyboard.press("Escape"); await page.waitForTimeout(400);
      const closed = await page.evaluate(() => document.getElementById("admin-sidebar").getBoundingClientRect().right <= 1);
      out.resp.push({ vp: `${w}x${h}`, route: "drawer", opens: open, escCloses: closed });
    }
    save();
    console.log("resp done", w, h);
  }
}

// ---------- logout + verify revocation ----------
{
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + "/", { waitUntil: "load" });
  const t0 = Date.now();
  await page.locator('button[aria-label="Sign out"]').first().click();
  await page.waitForURL(/\/login/, { timeout: 30000 }).catch(() => {});
  out.logout.ms = Date.now() - t0;
  out.logout.landedOn = page.url().replace(base, "");
  out.logout.cookiesAfter = (await ctx.cookies()).filter((c) => c.name.startsWith("lm_admin")).map((c) => c.name);
  // replay the pre-logout refresh cookie: must be rejected if Redis session was revoked
  if (refreshCookie) {
    const res = await fetch(base + "/api/auth/refresh", { method: "POST", headers: { cookie: `lm_admin_refresh_token=${refreshCookie}` }, redirect: "manual" });
    out.logout.replayOldRefreshStatus = res.status;
    out.logout.replayOldRefreshSetsAccess = (res.headers.get("set-cookie") || "").includes("lm_admin_access_token=ey");
  }
  const after = await fetch(base + "/students", { redirect: "manual" });
  out.logout.protectedPageAfter = { status: after.status, location: after.headers.get("location") };
  save();
  console.log("logout", JSON.stringify(out.logout));
}
await browser.close();
console.log("wrote", outFile);
