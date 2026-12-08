// Read-only page-by-page browser audit of student-web (one login, one logout).
// Usage: STUDENT_EMAIL=... STUDENT_PW=... node AUDIT_REPORTS/data/student/scripts/audit-pages.mjs [tag]
import { BASE, launch, login, logout, capture, apiOnly, duplicates, dismissCookies, VITALS_INIT, safeName, save, SHOTS } from "./lib.mjs";

const tag = process.argv[2] ?? "before";
const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(VITALS_INIT);
const { page: loginPage, loginMs } = await login(context);
const result = { tag, loginMs, pages: [], interactions: [], links: {}, deadLinks: [] };

// Resolve a real teacher id (read-only GET) for the profile / booking pages.
const disc = await context.request.get(`${BASE}/api/students/discover`);
const discJson = disc.ok() ? await disc.json() : { teachers: [] };
const teacherId = discJson.teachers?.[0]?.id;
result.teacherCount = discJson.teachers?.length ?? 0;

const routes = [
  "/dashboard", "/discover", "/classes", "/recordings", "/chat", "/wallet", "/profile",
  "/support", "/faq", "/terms", "/privacy", "/notifications", "/onboarding",
  ...(teacherId ? [`/teacher/${teacherId}`, `/teacher/${teacherId}/book`] : []),
  "/does-not-exist", "/forgot-password",
];

const allHrefs = new Set();

for (const route of routes) {
  const page = await context.newPage();
  const log = capture(page);
  const t = Date.now();
  let status = 0;
  try {
    const resp = await page.goto(`${BASE}${route}`, { waitUntil: "load", timeout: 90000 });
    status = resp?.status() ?? 0;
    await dismissCookies(page);
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  } catch (e) {
    log.pageErrors.push(String(e).slice(0, 200));
  }
  const loadMs = Date.now() - t;
  await page.waitForTimeout(500);
  const info = await page.evaluate(() => {
    const txt = document.body.innerText;
    const hrefs = [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
    const unnamed = [...document.querySelectorAll("button, a, [role=button]")].filter((el) => {
      const n = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").trim();
      return !n && !el.querySelector("img[alt]:not([alt=''])");
    }).length;
    const unlabeledInputs = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")].filter((i) => {
      return !(i.getAttribute("aria-label") || i.id && document.querySelector(`label[for="${i.id}"]`) || i.closest("label") || i.getAttribute("aria-labelledby"));
    }).length;
    return {
      url: location.pathname + location.search,
      title: document.title,
      h1: [...document.querySelectorAll("h1")].map((h) => h.textContent?.trim().slice(0, 80)),
      bodyChars: txt.length,
      hasSkeleton: !!document.querySelector(".animate-pulse, [aria-busy=true]"),
      hasErrorText: /couldn.t load|something went wrong|failed to load|try again/i.test(txt),
      hrefs,
      unnamed,
      unlabeledInputs,
      vitals: window.__vitals ? { lcp: Math.round(window.__vitals.lcp), cls: +window.__vitals.cls.toFixed(4), fcp: Math.round(window.__vitals.fcp), tbt: Math.round(window.__vitals.tbt) } : null,
    };
  });
  info.hrefs.forEach((h) => h && allHrefs.add(h));
  const api = apiOnly(log);
  const entry = {
    route, httpStatus: status, loadMs, finalUrl: info.url, title: info.title, h1: info.h1, bodyChars: info.bodyChars,
    stuckSkeleton: info.hasSkeleton, errorText: info.hasErrorText, unnamedControls: info.unnamed, unlabeledInputs: info.unlabeledInputs,
    vitals: info.vitals, apiRequests: api.length, totalRequests: log.requests.length,
    api: api.map((r) => `${r.method} ${r.url} ${r.status} ${r.ms}ms`),
    duplicateRequests: duplicates(api), failed: log.failed, consoleErrors: log.console, pageErrors: log.pageErrors,
    badApi: api.filter((r) => r.status >= 400).map((r) => `${r.method} ${r.url} ${r.status}`),
  };
  result.pages.push(entry);
  const bad = entry.httpStatus >= 400 || entry.pageErrors.length || entry.consoleErrors.some((c) => c.type === "error") || entry.stuckSkeleton || entry.errorText || entry.badApi.length;
  if (bad) await page.screenshot({ path: `${SHOTS}/${tag}_${safeName(route)}.png`, fullPage: false }).catch(() => {});
  await page.close();
}

// ---- Internal link check (GET page routes with the session; read-only) ----
const internal = [...allHrefs].filter((h) => h.startsWith("/") && !h.startsWith("//")).map((h) => h.split("#")[0]).filter(Boolean);
const uniq = [...new Set(internal)];
for (const h of uniq) {
  if (h.startsWith("/api/") || h.includes("[")) continue;
  const r = await context.request.get(`${BASE}${h}`, { maxRedirects: 0 }).catch(() => null);
  result.links[h] = r ? r.status() : "ERR";
  if (r && r.status() >= 400) result.deadLinks.push({ href: h, status: r.status() });
}

// ---- Read-only interactions on the desktop shell ----
const ip = await context.newPage();
const ilog = capture(ip);
const step = async (name, fn) => {
  const before = ilog.requests.length;
  try {
    const note = await fn();
    result.interactions.push({ name, ok: true, note: note ?? "", newRequests: ilog.requests.slice(before).filter((r) => r.url.startsWith("/api/")).map((r) => `${r.method} ${r.url} ${r.status} ${r.ms}ms`) });
  } catch (e) {
    result.interactions.push({ name, ok: false, error: String(e).slice(0, 240) });
    await ip.screenshot({ path: `${SHOTS}/${tag}_interaction_${safeName(name)}.png` }).catch(() => {});
  }
};
await ip.goto(`${BASE}/dashboard`, { waitUntil: "load" });
await dismissCookies(ip);
await ip.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

await step("Open notifications panel (bell)", async () => {
  await ip.getByRole("button", { name: /^Notifications/ }).click();
  await ip.getByRole("dialog").waitFor({ timeout: 8000 });
  const n = await ip.getByRole("dialog").innerText();
  await ip.keyboard.press("Escape");
  await ip.getByRole("dialog").waitFor({ state: "hidden", timeout: 4000 });
  return `panel text: ${n.replace(/\s+/g, " ").slice(0, 120)}`;
});
await step("Command palette Ctrl+K -> filter 'wallet'", async () => {
  await ip.keyboard.press("Control+k");
  await ip.getByRole("dialog").waitFor({ timeout: 5000 });
  await ip.keyboard.type("wallet");
  const t = await ip.getByRole("dialog").innerText();
  await ip.keyboard.press("Escape");
  return t.replace(/\s+/g, " ").slice(0, 100);
});
await step("Theme toggle (localStorage only)", async () => {
  const before = await ip.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await ip.getByRole("button", { name: /Switch to (dark|light) theme/ }).click();
  const after = await ip.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await ip.getByRole("button", { name: /Switch to (dark|light) theme/ }).click();
  return `${before} -> ${after}`;
});
await step("Classes tabs upcoming/past/cancelled", async () => {
  await ip.goto(`${BASE}/classes`, { waitUntil: "load" });
  const notes = [];
  for (const name of [/past/i, /cancel/i, /upcoming/i]) {
    const tab = ip.getByRole("tab", { name }).or(ip.getByRole("button", { name })).first();
    await tab.click({ timeout: 8000 });
    await ip.waitForTimeout(800);
    notes.push(`${name}: ${(await ip.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 70)}`);
  }
  return notes.join(" | ");
});
await step("Discover search 'a' + sort + availability filter", async () => {
  await ip.goto(`${BASE}/discover`, { waitUntil: "load" });
  await ip.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const box = ip.getByRole("searchbox").or(ip.getByPlaceholder(/search/i)).first();
  await box.fill("an");
  await ip.waitForTimeout(1200);
  const cards = await ip.locator("main a[href^='/teacher/']").count();
  await box.fill("");
  return `cards visible for 'an': ${cards}`;
});
await step("Discover: first teacher card -> profile (client nav)", async () => {
  await ip.goto(`${BASE}/discover`, { waitUntil: "load" });
  await ip.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const a = ip.locator("main a[href^='/teacher/']").first();
  await a.click({ timeout: 10000 });
  await ip.waitForURL(/\/teacher\//, { timeout: 15000 });
  return ip.url().replace(/[0-9a-f-]{36}/, "<id>");
});
await step("Wallet: open Top up dialog (do not submit)", async () => {
  await ip.goto(`${BASE}/wallet`, { waitUntil: "load" });
  const b = ip.getByRole("button", { name: /top.?up|add coins|buy coins/i }).first();
  await b.click({ timeout: 10000 });
  await ip.getByRole("dialog").waitFor({ timeout: 8000 });
  const t = (await ip.getByRole("dialog").innerText()).replace(/\s+/g, " ").slice(0, 140);
  await ip.keyboard.press("Escape");
  return t;
});
await step("FAQ: expand first item", async () => {
  await ip.goto(`${BASE}/faq`, { waitUntil: "load" });
  const b = ip.locator("main button[aria-expanded]").first();
  await b.click({ timeout: 8000 });
  return `aria-expanded=${await b.getAttribute("aria-expanded")}`;
});
await step("Profile: tabs / sections visible (no save)", async () => {
  await ip.goto(`${BASE}/profile`, { waitUntil: "load" });
  await ip.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  return (await ip.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 160);
});
await ip.close();

result.sessionClosed = await logout(loginPage);
await browser.close();
save(`pages-${tag}.json`, result);
console.log(JSON.stringify({ pages: result.pages.map((p) => ({ r: p.route, s: p.httpStatus, ms: p.loadMs, api: p.apiRequests, dup: p.duplicateRequests.length, err: p.consoleErrors.length + p.pageErrors.length, bad: p.badApi, skel: p.stuckSkeleton })), dead: result.deadLinks, interactions: result.interactions.map((i) => [i.name, i.ok]), loggedOut: result.sessionClosed }, null, 1));
