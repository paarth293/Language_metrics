import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";

/**
 * Admin portal, end to end in a real browser, with the real password + TOTP
 * sign-in. 2FA is never bypassed: the test holds the authenticator secret of an
 * admin account that exists only in the isolated database.
 *
 * Runs against an ISOLATED stack (local database, no production credentials).
 * It approves a teacher and changes a student's coins, so never point it at a
 * real environment. Needs:
 *   ADMIN_PANEL_URL     default http://localhost:4001
 *   ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_TOTP_SECRET
 *   E2E_TEACHER_ID      id of a PENDING teacher
 *   E2E_STUDENT_EMAIL   email of a student to credit with coins
 * Without them the whole file is skipped, not passed.
 */
const BASE = process.env.ADMIN_PANEL_URL || "http://localhost:4001";
const EMAIL = process.env.ADMIN_EMAIL;
const PASSWORD = process.env.ADMIN_PASSWORD;
const SECRET = process.env.ADMIN_TOTP_SECRET;
const TEACHER_ID = process.env.E2E_TEACHER_ID;
const STUDENT_EMAIL = process.env.E2E_STUDENT_EMAIL;

/** A code that cannot expire while the request is in flight. */
async function freshCode(): Promise<string> {
  const left = 30 - ((Date.now() / 1000) % 30);
  if (left < 6) await new Promise((r) => setTimeout(r, (left + 1) * 1000));
  return generate({ secret: SECRET! });
}

/** The whole two-step sign-in, for tests that are not about the sign-in itself. */
async function signIn(page: Page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.locator('input[name="email"]').fill(EMAIL!);
  await page.locator('input[name="password"]').fill(PASSWORD!);
  await page.locator('button[type="submit"]').click();
  await page.locator('input[name="totp"]').waitFor();
  await page.locator('input[name="totp"]').fill(await freshCode());
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(`${BASE}/`, { timeout: 120_000 });
}

async function open(page: Page, path: string) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  // Some admin pages keep polling and never go idle, so a bounded wait, not a requirement.
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
}

test.describe("admin journey", () => {
  test.skip(!EMAIL || !PASSWORD || !SECRET || !TEACHER_ID || !STUDENT_EMAIL, "admin credentials and fixtures are not set");
  test.describe.configure({ mode: "serial", timeout: 240_000 });

  // One browser context for the whole signed-in run. Refresh tokens rotate, so
  // reusing a saved copy of the cookies across contexts would (correctly) be
  // treated as a stolen token and end every session.
  let session: BrowserContext;
  const serverErrors: string[] = [];
  const watch = (page: Page) =>
    page.on("response", (res) => {
      const url = new URL(res.url());
      if (url.origin === new URL(BASE).origin && res.status() >= 500) serverErrors.push(`${res.status()} ${url.pathname}`);
    });

  test("signed out, every admin page and API asks for a login", async ({ page, request }) => {
    for (const path of ["/", "/teachers", "/students", "/payments", "/payouts", "/live", "/audit-logs", "/settings"]) {
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      await expect(page, path).toHaveURL(/\/login/);
    }
    for (const [method, path] of [
      ["GET", "/api/admin/live/rooms"],
      ["GET", "/api/admin/live/costs"],
      ["POST", `/api/admin/live/rooms/${TEACHER_ID}/end`],
      ["POST", `/api/admin/users/${TEACHER_ID}/coins`],
    ] as const) {
      const res = await request.fetch(`${BASE}${path}`, { method, data: method === "POST" ? {} : undefined, maxRedirects: 0 });
      expect([401, 403, 307], `${method} ${path} -> ${res.status()}`).toContain(res.status());
    }
  });

  test("a wrong password is refused and the page stays on the login", async ({ page }) => {
    await open(page, "/login");
    await page.locator('input[name="email"]').fill("nobody@example.test");
    await page.locator('input[name="password"]').fill("not the password");
    await page.locator('button[type="submit"]').click();
    await expect(page.locator("p[role=alert]")).toContainText(/invalid credentials/i);
    await expect(page).toHaveURL(/\/login/);
  });

  test("two-factor sign-in: the password step keeps what was typed, a wrong code is refused, the right code signs in", async ({ browser }) => {
    session = await browser.newContext();
    const page = await session.newPage();
    await open(page, "/login");
    await page.locator('input[name="email"]').fill(EMAIL!);
    await page.locator('input[name="password"]').fill(PASSWORD!);
    await page.locator('button[type="submit"]').click();

    await expect(page.locator('input[name="totp"]')).toBeVisible();
    // The regression: React used to empty both fields here, so the next submit always failed.
    await expect(page.locator('input[name="email"]')).toHaveValue(EMAIL!);
    await expect(page.locator('input[name="password"]')).toHaveValue(PASSWORD!);

    await page.locator('input[name="totp"]').fill("000000");
    await page.locator('button[type="submit"]').click();
    await expect(page.locator("p[role=alert]")).toContainText(/invalid two-factor/i);
    await expect(page).toHaveURL(/\/login/);

    // The form returns to the first step; the credentials are still there.
    await expect(page.locator('input[name="password"]')).toHaveValue(PASSWORD!);
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('input[name="totp"]')).toBeVisible();
    await page.locator('input[name="totp"]').fill(await freshCode());
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(`${BASE}/`, { timeout: 120_000 });
    await page.close();
  });

  const pages = ["/", "/teachers", "/students", "/classes", "/payments", "/payouts", "/live", "/analytics", "/audit-logs", "/security", "/settings", "/invoices", "/complaints", "/reviews", "/recordings", "/coupons", "/languages", "/courses", "/admin-users", "/notifications"];
  for (const path of pages) {
    test(`signed in: ${path} opens, survives a refresh, and nothing returns a 5xx`, async () => {
      const page = await session.newPage();
      watch(page);
      const before = serverErrors.length;
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      await expect(page).not.toHaveURL(/\/login/);
      await expect(page.locator("body")).not.toContainText(/application error|unhandled runtime error/i);
      await expect(page.locator("main, h1, h2").first()).toBeVisible({ timeout: 60_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page).not.toHaveURL(/\/login/);
      expect(serverErrors.slice(before)).toEqual([]);
      await page.close();
    });
  }

  test("teacher management: a pending teacher is approved from the admin page", async () => {
    const page = await session.newPage();
    await open(page, `/teachers/${TEACHER_ID}`);
    await page.getByRole("button", { name: "Approve Teacher" }).click();
    // The action sends the admin on to a list; come back to the teacher to see the stored result.
    await page.waitForURL((url) => !url.pathname.endsWith(TEACHER_ID!), { timeout: 60_000 });
    await open(page, `/teachers/${TEACHER_ID}`);
    await expect(page.getByRole("button", { name: "Approve Teacher" })).toBeDisabled();
    await expect(page.locator("body")).toContainText(/approved/i);
    await page.close();
  });

  test("student management: coins are added to a student from the admin page, with a reason", async () => {
    const page = await session.newPage();
    await page.goto(`${BASE}/students`, { waitUntil: "domcontentloaded" });
    const search = page.getByPlaceholder("Search students");
    await expect(search).toBeVisible({ timeout: 90_000 });
    await search.fill(STUDENT_EMAIL!);
    await search.press("Enter"); // the directory filters on the server
    const row = page.getByRole("row").filter({ hasText: STUDENT_EMAIL! });
    await expect(row).toHaveCount(1, { timeout: 60_000 });
    const href = await row.getByRole("link", { name: "View Profile" }).getAttribute("href");
    expect(href).toMatch(/^\/students\/[0-9a-f-]{36}$/);
    await open(page, href!);
    await expect(page.locator("textarea").first()).toBeVisible({ timeout: 90_000 });

    // Typed before the page has hydrated, text is wiped; so check it stuck.
    const amount = page.locator('input[type="number"]').first();
    const reason = page.locator("textarea").first();
    await expect(async () => {
      await amount.fill("1000");
      await reason.fill("End-to-end test credit");
      await expect(amount).toHaveValue("1000");
      await expect(reason).toHaveValue("End-to-end test credit");
      await expect(page.getByRole("button", { name: "Review" })).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: "Review" }).click();

    // Changing a balance re-asks for the admin password and an authenticator code.
    await page.locator('input[type="password"]').fill(PASSWORD!);
    await page.getByLabel("Authenticator code").fill(await freshCode());
    await page.getByRole("button", { name: "Confirm", exact: true }).click();

    await expect(page.locator("body")).toContainText(/Added 1,000 coins/, { timeout: 60_000 });
    await expect(page.locator("body")).toContainText(/New spendable balance: 1,000/);
    await page.close();
  });

  test("session management: ending a class that does not exist is refused, not a crash", async () => {
    const page = await session.newPage();
    await open(page, "/live");
    await expect(page.locator("body")).toContainText(/classes in progress/i);
    const res = await page.request.post(`${BASE}/api/admin/live/rooms/00000000-0000-4000-8000-000000000000/end`, { data: {} });
    expect([400, 403, 404], `force-end of an unknown class -> ${res.status()}`).toContain(res.status());
    await page.close();
  });

  test("an admin cannot reach the teacher or student session by cookie: the admin cookies are their own", async () => {
    const names = (await session.cookies()).map((c) => c.name);
    expect(names.some((n) => n.startsWith("lm_admin_"))).toBe(true);
    expect(names.some((n) => n.startsWith("lm_teacher_") || n.startsWith("lm_student_"))).toBe(false);
  });

  test("session expiry: with the access token gone, the refresh token silently renews the session; with both gone, the login is asked for", async () => {
    await session.clearCookies({ name: "lm_admin_access_token" });
    const page = await session.newPage();
    await page.goto(`${BASE}/teachers`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(`${BASE}/teachers`);
    expect((await session.cookies()).some((c) => c.name === "lm_admin_access_token")).toBe(true);

    await session.clearCookies();
    await page.goto(`${BASE}/teachers`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/login/);
    await page.close();
    await session.close();
  });

  test("signing out ends the session", async ({ browser }: { browser: Browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page);
    await open(page, "/");
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/login/, { timeout: 60_000 });
    await page.goto(`${BASE}/teachers`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/login/);
    await context.close();
  });

  test("the whole journey never produced a 5xx", async () => {
    expect(serverErrors).toEqual([]);
  });
});
