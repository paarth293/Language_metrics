// Shared helpers for the student-web audit scripts. No secrets are written to disk:
// the password is read from STUDENT_PW at run time and never logged.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

export const BASE = process.env.STUDENT_URL ?? "http://localhost:3002";
export const OUT = path.resolve("AUDIT_REPORTS/data/student");
export const SHOTS = path.join(OUT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

export function requireCreds() {
  if (!process.env.STUDENT_EMAIL || !process.env.STUDENT_PW) throw new Error("Set STUDENT_EMAIL and STUDENT_PW");
  return { email: process.env.STUDENT_EMAIL, password: process.env.STUDENT_PW };
}

export const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

export async function launch() {
  return chromium.launch({ headless: true });
}

/** Script that records web vitals into window.__vitals. */
export const VITALS_INIT = `
(() => {
  const v = { lcp: 0, cls: 0, fcp: 0, tbt: 0, inp: 0, longtasks: 0, events: [] };
  window.__vitals = v;
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) v.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') v.fcp = e.startTime; }).observe({ type: 'paint', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { v.longtasks++; if (e.duration > 50) v.tbt += e.duration - 50; } }).observe({ type: 'longtask', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.interactionId) { v.events.push(e.duration); v.inp = Math.max(v.inp, e.duration); } } }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {}
})();
`;

/** Attach network + console capture to a page. Returns a log object. */
export function capture(page) {
  const log = { requests: [], failed: [], console: [], pageErrors: [], t0: Date.now() };
  const pending = new Map();
  page.on("request", (r) => {
    pending.set(r, Date.now());
  });
  page.on("response", async (r) => {
    const req = r.request();
    const start = pending.get(req) ?? Date.now();
    let size = 0;
    try {
      const h = await r.allHeaders();
      size = Number(h["content-length"] ?? 0);
    } catch {}
    log.requests.push({
      method: req.method(),
      url: req.url().replace(BASE, ""),
      status: r.status(),
      ms: Date.now() - start,
      type: req.resourceType(),
      size,
    });
  });
  page.on("requestfailed", (r) => {
    log.failed.push({ method: r.method(), url: r.url().replace(BASE, ""), error: r.failure()?.errorText ?? "?" });
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") log.console.push({ type: m.type(), text: m.text().slice(0, 300) });
  });
  page.on("pageerror", (e) => log.pageErrors.push(String(e).slice(0, 300)));
  return log;
}

export const apiOnly = (log) => log.requests.filter((r) => r.url.startsWith("/api/"));

export function duplicates(reqs) {
  const m = new Map();
  for (const r of reqs) {
    const k = `${r.method} ${r.url.split("&_rsc")[0]}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].filter(([, n]) => n > 1).map(([k, n]) => ({ req: k, count: n }));
}

export async function dismissCookies(page) {
  const btn = page.getByRole("button", { name: /^(accept|decline)/i }).first();
  if (await btn.isVisible({ timeout: 800 }).catch(() => false)) await btn.click().catch(() => {});
}

export async function login(context) {
  const { email, password } = requireCreds();
  const page = await context.newPage();
  const t = Date.now();
  await page.goto(`${BASE}/login`, { waitUntil: "load" });
  await dismissCookies(page);
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.locator('input[type="password"]').first().press("Enter");
  await page.waitForURL((u) => u.pathname.startsWith("/dashboard"), { timeout: 60000 });
  return { page, loginMs: Date.now() - t };
}

/** Sign out through the sidebar button so the Redis session is revoked server-side. */
export async function logout(page) {
  try {
    await page.goto(`${BASE}/dashboard`, { waitUntil: "load" });
    const btn = page.getByRole("button", { name: "Sign out" }).first();
    await btn.waitFor({ timeout: 20000 });
    // On mobile the sidebar is off-canvas; the button is still in the DOM, click via JS.
    await btn.evaluate((el) => el.click());
    await page.waitForURL((u) => u.pathname === "/login" || u.pathname === "/", { timeout: 20000 });
    return true;
  } catch (e) {
    // Fallback: call the logout route directly (same revocation).
    const r = await page.request.post(`${BASE}/api/auth/logout`, { headers: { origin: BASE } }).catch(() => null);
    return r ? r.ok() : false;
  }
}

export const safeName = (s) => s.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
export const save = (name, obj) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 2));
