/**
 * Responsive layout and navigation checks on the production builds, at four
 * widths, for the pages people use most in each app:
 *   - nothing overflows sideways (the classic mobile bug)
 *   - below the desktop breakpoint the sidebar starts hidden, the menu button
 *     opens it, it is usable within its 300 ms transition, and it closes again
 *   - at desktop width the sidebar is simply there
 * A screenshot of every page at every width goes to test-results/staging/layouts.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { URLS, adminLogin, studentLogin } from "./helpers";

const VIEWPORTS = [
  { name: "phone-360", width: 360, height: 740 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "laptop-1366", width: 1366, height: 768 },
  { name: "desktop-1920", width: 1920, height: 1080 },
];
/** Both apps switch to the persistent sidebar at Tailwind's lg breakpoint. */
const DESKTOP_MIN = 1024;
/** The drawer animates for 300 ms; allow scheduling slack, but not seconds. */
const DRAWER_BUDGET_MS = 800;

const shots = join(__dirname, "..", "..", "test-results", "staging", "layouts");
mkdirSync(shots, { recursive: true });

type App = {
  name: string;
  login?: (page: Page) => Promise<void>;
  pages: string[];
  open?: RegExp;
  close?: RegExp;
  nav?: { name: RegExp };
};

const APPS: App[] = [
  {
    name: "student",
    login: studentLogin,
    pages: ["/dashboard", "/discover", "/classes", "/wallet", "/profile"],
    open: /Open navigation menu/i,
    close: /Close navigation menu/i,
    nav: { name: /Main navigation/i },
  },
  {
    name: "admin",
    login: adminLogin,
    pages: ["/", "/teachers", "/students", "/payments", "/complaints"],
    open: /Open navigation/i,
    close: /Close navigation/i,
  },
  { name: "teacher-public", pages: ["/", "/login"] },
  { name: "student-public", pages: ["/login"] },
];

const base = (app: string) => (app.startsWith("admin") ? URLS.admin : app.startsWith("teacher") ? URLS.teacher : URLS.student);

async function signedInPage(browser: Browser, app: App, width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  if (app.login) await app.login(page);
  return page;
}

/** Horizontal overflow in CSS px, and the widest offending element if any. */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const scroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
    let culprit = "";
    if (scroll > 1) {
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (r.right > vw + 1 && r.width > 0 && getComputedStyle(el).position !== "fixed") {
          culprit = `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} right=${Math.round(r.right)}`;
          break;
        }
      }
    }
    // Controls past the right edge are fine inside a sideways-scrolling
    // container (wide admin tables); anywhere else they can't be reached.
    const unreachable: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("a, button, input, select, textarea"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.left < vw) continue;
      let scroller = false;
      for (let a = el.parentElement; a; a = a.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(a).overflowX) && a.scrollWidth > a.clientWidth) {
          scroller = true;
          break;
        }
      }
      const hidden = getComputedStyle(el).visibility === "hidden" || el.closest("[aria-hidden=true], [inert]");
      if (!scroller && !hidden) unreachable.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}"`);
    }
    return { scroll, culprit, unreachable };
  });
}

for (const app of APPS) {
  for (const vp of VIEWPORTS) {
    test(`${app.name} @ ${vp.name}`, async ({ browser }) => {
      const page = await signedInPage(browser, app, vp.width, vp.height);
      const problems: string[] = [];

      for (const path of app.pages) {
        const res = await page.goto(`${base(app.name)}${path}`);
        expect(res?.status(), `${path} status`).toBeLessThan(400);
        await page.waitForLoadState("networkidle").catch(() => undefined);
        if (app.login) expect(new URL(page.url()).pathname, `${path} must not bounce to login`).not.toBe("/login");

        const { scroll, culprit, unreachable } = await overflow(page);
        if (scroll > 1) problems.push(`${path}: overflows sideways by ${scroll}px (${culprit})`);
        if (unreachable.length) problems.push(`${path}: controls off screen with no way to scroll to them: ${unreachable.slice(0, 5).join(", ")}`);
        await page.screenshot({ path: join(shots, `${app.name}${path.replace(/\//g, "_") || "_root"}@${vp.name}.png`), fullPage: true });
      }

      if (app.open) {
        const opener = page.getByRole("button", { name: app.open });
        if (vp.width < DESKTOP_MIN) {
          await expect(opener, "menu button on small screens").toBeVisible();
          const t = Date.now();
          await opener.click();
          const closer = page.getByRole("button", { name: app.close! }).first();
          await expect(closer).toBeVisible();
          // The first link in the drawer must be on screen and clickable.
          const link = page.locator("aside a, nav a").first();
          await expect(link).toBeInViewport();
          const openedIn = Date.now() - t;
          console.log(`${app.name} @ ${vp.name}: drawer usable after ${openedIn} ms`);
          if (openedIn > DRAWER_BUDGET_MS) problems.push(`drawer took ${openedIn}ms to open`);
          await closer.click();
          await expect(link).not.toBeInViewport({ timeout: 2_000 });
        } else {
          await expect(opener, "no menu button on desktop").toBeHidden();
          await expect(page.locator("aside a, nav a").first()).toBeInViewport();
        }
      }

      expect(problems, problems.join("\n")).toEqual([]);
      await page.context().close();
    });
  }
}
