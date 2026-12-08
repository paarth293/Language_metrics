import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";

/**
 * Responsive audit of the signed-in pages of one portal, at whatever viewport
 * the Playwright project sets (desktop-chrome, laptop, tablet-ipad,
 * mobile-iphone, mobile-android). Read-only: it signs in and looks.
 *
 *   RESP_PORTAL = student | admin | teacher        (required; skipped without it)
 *   student: STUDENT_WEB_URL (default http://localhost:4002), E2E_STUDENT_EMAIL, E2E_STUDENT_PASSWORD, E2E_TEACHER_ID
 *   admin:   ADMIN_PANEL_URL (default http://localhost:4001), ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_TOTP_SECRET, E2E_TEACHER_ID
 *   teacher: TEACHER_WEB_URL (default http://localhost:3000), TEACHER_EMAIL, TEACHER_PASSWORD
 *
 * What counts as a failure: the page scrolls sideways, content is clipped
 * inside <main>, a visible element sticks out past the right edge of the
 * screen without a scrolling container around it, there is no way to reach
 * the navigation, or any request returned a 5xx.
 */
const PORTAL = process.env.RESP_PORTAL;
const env = (name: string) => process.env[name] ?? "";

const PORTALS = {
  student: {
    base: process.env.STUDENT_WEB_URL || "http://localhost:4002",
    ready: () => !!(env("E2E_STUDENT_EMAIL") && env("E2E_STUDENT_PASSWORD") && env("E2E_TEACHER_ID")),
    home: "/dashboard",
    pages: () => ["/dashboard", "/discover", "/classes", "/wallet", "/chat", "/notifications", "/profile", "/recordings", "/support", "/faq", `/teacher/${env("E2E_TEACHER_ID")}`, `/teacher/${env("E2E_TEACHER_ID")}/book`],
  },
  admin: {
    base: process.env.ADMIN_PANEL_URL || "http://localhost:4001",
    ready: () => !!(env("ADMIN_EMAIL") && env("ADMIN_PASSWORD") && env("ADMIN_TOTP_SECRET") && env("E2E_TEACHER_ID")),
    home: "/",
    pages: () => ["/", "/teachers", `/teachers/${env("E2E_TEACHER_ID")}`, "/students", "/payments", "/payouts", "/live", "/audit-logs", "/settings"],
  },
  teacher: {
    base: process.env.TEACHER_WEB_URL || "http://localhost:3000",
    ready: () => !!(env("TEACHER_EMAIL") && env("TEACHER_PASSWORD")),
    home: "/teacher/dashboard",
    pages: () => ["/teacher/dashboard", "/teacher/schedule", "/teacher/sessions", "/teacher/students", "/teacher/chat", "/teacher/earnings", "/teacher/profile", "/teacher/notifications"],
  },
} as const;

const portal = PORTAL && PORTAL in PORTALS ? PORTALS[PORTAL as keyof typeof PORTALS] : null;
const BASE = portal?.base ?? "";

async function signIn(page: Page) {
  const go = (path: string) => page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  const settle = () => page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  if (PORTAL === "admin") {
    await go("/login");
    await settle();
    await page.locator('input[name="email"]').fill(env("ADMIN_EMAIL"));
    await page.locator('input[name="password"]').fill(env("ADMIN_PASSWORD"));
    await page.locator('button[type="submit"]').click();
    await page.locator('input[name="totp"]').waitFor({ timeout: 90_000 });
    const left = 30 - ((Date.now() / 1000) % 30);
    if (left < 6) await new Promise((r) => setTimeout(r, (left + 1) * 1000));
    await page.locator('input[name="totp"]').fill(await generate({ secret: env("ADMIN_TOTP_SECRET") }));
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(`${BASE}/`, { timeout: 120_000 });
    return;
  }
  const teacher = PORTAL === "teacher";
  await go(teacher ? "/login/teacher" : "/login");
  await settle();
  await page.getByRole("button", { name: "Decline" }).click({ timeout: 3_000 }).catch(() => {});
  // Typing before React hydrates is wiped, so fill until the value sticks.
  await expect(async () => {
    await page.getByPlaceholder("Enter your email").fill(teacher ? env("TEACHER_EMAIL") : env("E2E_STUDENT_EMAIL"));
    await page.locator("#login-password").fill(teacher ? env("TEACHER_PASSWORD") : env("E2E_STUDENT_PASSWORD"));
    await expect(page.locator("#login-password")).not.toHaveValue("");
  }).toPass({ timeout: 60_000 });
  await page.getByRole("button", { name: teacher ? "Sign in as Teacher" : "Sign in as Student" }).click();
  await expect(page).toHaveURL(`${BASE}${portal!.home}`, { timeout: 120_000 });
}

/** Everything that makes a page look broken on a small screen, as readable strings. */
async function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    const root = document.documentElement;
    if (root.scrollWidth > vw + 1) out.push(`page scrolls sideways: ${root.scrollWidth}px wide in a ${vw}px screen`);
    const main = document.querySelector("main");
    if (main && main.scrollWidth > main.clientWidth + 1) out.push(`content clipped inside <main>: ${main.scrollWidth}px of content in ${main.clientWidth}px`);

    const describe = (el: Element) => {
      const id = el.id ? `#${el.id}` : "";
      const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
      return `${el.tagName.toLowerCase()}${id}${cls ? "." + cls : ""} "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 30)}"`;
    };
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if ((o === "auto" || o === "scroll" || o === "hidden" || o === "clip") && p.getBoundingClientRect().right <= vw + 1) return true;
      }
      return false;
    };
    const seen: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || style.position === "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > vw + 1 && r.left < vw && !inScroller(el)) {
        // Only report the outermost offender, not every child of it.
        if (!seen.some((s) => s && el.closest(`[data-seen="1"]`))) {
          el.setAttribute("data-seen", "1");
          seen.push(describe(el));
        }
      }
      if (seen.length >= 5) break;
    }
    document.querySelectorAll("[data-seen]").forEach((e) => e.removeAttribute("data-seen"));
    for (const s of seen) out.push(`sticks out past the right edge: ${s}`);
    return out;
  });
}

/** Can a person get to the other pages from here? A visible sidebar, or a visible menu button. */
async function navigationReachable(page: Page): Promise<boolean> {
  const visible = async (selector: string) => {
    const items = page.locator(selector);
    for (let i = 0; i < Math.min(await items.count(), 12); i++) if (await items.nth(i).isVisible()) return true;
    return false;
  };
  return (await visible("nav a[href]")) || (await visible('button[aria-label*="menu" i], button[aria-label*="navigation" i], button[aria-label*="sidebar" i], button[aria-expanded]'));
}

test.describe(`responsive: ${PORTAL ?? "no portal"}`, () => {
  test.skip(!portal || !portal.ready(), "RESP_PORTAL and that portal's credentials are not set");
  test.describe.configure({ mode: "serial", timeout: 1_200_000 });

  let session: BrowserContext;
  const serverErrors: string[] = [];

  test("sign in", async ({ browser }) => {
    session = await browser.newContext({ ...test.info().project.use });
    const page = await session.newPage();
    await signIn(page);
    await page.close();
  });

  test("every page fits the screen, keeps its navigation reachable, and returns no 5xx", async () => {
    const found: string[] = [];
    for (const path of portal!.pages()) {
      const page = await session.newPage();
      page.on("response", (res) => {
        const url = new URL(res.url());
        if (url.origin === new URL(BASE).origin && res.status() >= 500) serverErrors.push(`${res.status()} ${url.pathname}`);
      });
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await expect(page.locator("main, h1").first()).toBeVisible({ timeout: 120_000 });
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      // Let late-arriving data (tables, cards) render before measuring.
      await expect(page.locator('[aria-busy="true"], .animate-pulse').first()).toBeHidden({ timeout: 8_000 }).catch(() => {});

      for (const p of await problems(page)) found.push(`${path}: ${p}`);
      if (!(await navigationReachable(page))) found.push(`${path}: no visible navigation and no menu button`);
      await page.close();
    }
    expect(found, `layout problems at ${test.info().project.name}`).toEqual([]);
    expect(serverErrors).toEqual([]);
  });

  test("sign out", async () => {
    await session?.close();
  });
});
