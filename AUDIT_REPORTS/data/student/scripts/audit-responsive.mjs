// Responsive audit across 5 viewports (read-only; one login, one logout).
import { BASE, launch, login, logout, dismissCookies, safeName, save, SHOTS } from "./lib.mjs";
const tag = process.argv[2] ?? "before";
const VPS = [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844]];
const ROUTES = ["/dashboard", "/discover", "/classes", "/recordings", "/chat", "/wallet", "/profile", "/support", "/faq", "/notifications", "/terms"];
const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const { page: lp } = await login(context);
const teacherId = (await (await context.request.get(`${BASE}/api/students/discover`)).json()).teachers?.[0]?.id;
if (teacherId) ROUTES.push(`/teacher/${teacherId}`, `/teacher/${teacherId}/book`);
const results = [];
const page = await context.newPage();
for (const [w, h] of VPS) {
  await page.setViewportSize({ width: w, height: h });
  for (const route of ROUTES) {
    await page.goto(`${BASE}${route}`, { waitUntil: "load", timeout: 90000 });
    await dismissCookies(page);
    await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const vw = window.innerWidth;
      const doc = document.documentElement;
      const main = document.querySelector("main");
      const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
      const inDrawer = (el) => !!el.closest("aside") && vw < 1024;
      const overflowing = [...(main ?? document.body).querySelectorAll("*")].filter((el) => { if (!vis(el)) return false; const r = el.getBoundingClientRect(); return r.right > vw + 1 && !el.closest("[class*=overflow-x-auto], [class*=overflow-auto], .hide-scrollbar, table"); }).slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${(el.className?.toString() ?? "").split(" ").slice(0, 3).join(".")} r=${Math.round(el.getBoundingClientRect().right)}`);
      const small = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, [role=button], [role=tab]")].filter((el) => vis(el) && !inDrawer(el)).filter((el) => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map((el) => `${el.tagName.toLowerCase()}:${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}:${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
      const clipped = [...(main ?? document.body).querySelectorAll("h1,h2,h3,p,span,button,a")].filter((el) => vis(el) && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow === "visible" && getComputedStyle(el).textOverflow !== "ellipsis" && el.children.length === 0).length;
      const hamburger = document.querySelector('button[aria-label="Open navigation menu"]');
      return {
        vw, docScrollW: doc.scrollWidth, hOverflow: doc.scrollWidth > vw + 1, mainScrollW: main?.scrollWidth ?? 0,
        overflowing, smallTargets: small.length, smallSample: small.slice(0, 6), clippedText: clipped,
        hamburgerVisible: !!hamburger && vis(hamburger), sidebarVisible: (() => { const a = document.querySelector("aside"); if (!a) return false; const r = a.getBoundingClientRect(); return r.right > 0 && r.left < vw; })(),
      };
    });
    const row = { vp: `${w}x${h}`, route, ...m };
    const bad = m.hOverflow || m.overflowing.length;
    if (bad) await page.screenshot({ path: `${SHOTS}/${tag}_resp_${w}_${safeName(route)}.png` }).catch(() => {});
    // Drawer behaviour below lg
    if (w < 1024 && route === "/dashboard") {
      const hb = page.locator('button[aria-label="Open navigation menu"]');
      await hb.click().catch(() => {});
      await page.waitForTimeout(400);
      row.drawerOpens = await page.evaluate(() => { const a = document.querySelector("aside"); const r = a.getBoundingClientRect(); return r.left >= 0 && r.right > 100; });
      await page.screenshot({ path: `${SHOTS}/${tag}_drawer_${w}.png` }).catch(() => {});
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      row.drawerClosesOnEscape = await page.evaluate(() => { const a = document.querySelector("aside"); const r = a.getBoundingClientRect(); return r.right <= 0; });
      if (!row.drawerClosesOnEscape) { await page.mouse.click(w - 10, h / 2).catch(() => {}); await page.waitForTimeout(400); row.drawerClosesOnOverlayClick = await page.evaluate(() => document.querySelector("aside").getBoundingClientRect().right <= 0); }
    }
    results.push(row);
  }
}
const closed = await logout(lp);
await browser.close();
save(`responsive-${tag}.json`, results);
const flagged = results.filter((r) => r.hOverflow || r.overflowing.length);
console.log(JSON.stringify({ rows: results.length, overflowRows: flagged.map((r) => [r.vp, r.route, r.docScrollW, r.overflowing[0]]), drawer: results.filter((r) => r.drawerOpens !== undefined).map((r) => [r.vp, r.drawerOpens, r.drawerClosesOnEscape, r.drawerClosesOnOverlayClick]), loggedOut: closed }, null, 1));
