import { test, expect, type Page } from "@playwright/test";

/**
 * Teacher portal, end to end in a real browser.
 *
 * Read-only: it signs in, opens every teacher page, checks redirects and
 * signs out. It books, pays, ends and records nothing.
 *
 * Needs a teacher account and a running teacher-web:
 *   TEACHER_WEB_URL   default http://localhost:3000
 *   TEACHER_EMAIL, TEACHER_PASSWORD   never commit these
 * Without the account the whole file is skipped, not passed.
 */
const BASE = process.env.TEACHER_WEB_URL || "http://localhost:3000";
const EMAIL = process.env.TEACHER_EMAIL;
const PASSWORD = process.env.TEACHER_PASSWORD;

test.describe("teacher journey", () => {
  test.skip(!EMAIL || !PASSWORD, "TEACHER_EMAIL and TEACHER_PASSWORD are not set");
  test.describe.configure({ mode: "serial", timeout: 180_000 }); // a dev server compiles each route on first use

  const serverErrors: string[] = [];
  const meCalls: string[] = [];

  async function watch(page: Page) {
    page.on("response", (res) => {
      const url = new URL(res.url());
      if (url.origin !== new URL(BASE).origin) return;
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${url.pathname}`);
      if (url.pathname === "/api/auth/me") meCalls.push(url.pathname);
    });
  }

  test("a signed-out visitor to a teacher page is sent to log in, keeping the destination", async ({ page }) => {
    await page.goto(`${BASE}/teacher/dashboard`);
    await expect(page).toHaveURL(/\/login/);
    expect(decodeURIComponent(new URL(page.url()).search)).toContain("/teacher/dashboard");
  });

  test("a signed-out visitor cannot open a class room page without being sent to log in", async ({ page }) => {
    await page.goto(`${BASE}/live/00000000-0000-4000-8000-000000000000`);
    await expect(page).toHaveURL(/\/login/);
  });

  test("teacher signs in and lands on the dashboard", async ({ page }) => {
    await watch(page);
    await page.goto(`${BASE}/login/teacher`);
    await page.getByPlaceholder("Enter your email").fill(EMAIL!);
    await page.locator("#login-password").fill(PASSWORD!);
    // The cookie banner sits over the button until a choice is made.
    await page.getByRole("button", { name: "Decline" }).click({ timeout: 5_000 }).catch(() => {});
    await page.getByRole("button", { name: "Sign in as Teacher" }).click();
    await expect(page).toHaveURL(/\/teacher\/dashboard/, { timeout: 30_000 });
    await expect(page.locator("body")).not.toContainText("Application error");
    await page.context().storageState({ path: "tests/e2e/.teacher-auth.json" });
  });

  const pages: Array<[string, RegExp]> = [
    ["/teacher/dashboard", /\/teacher\/dashboard/],
    ["/teacher/schedule", /\/teacher\/schedule/],
    ["/teacher/sessions", /\/teacher\/sessions/],
    ["/teacher/students", /\/teacher\/students/],
    ["/teacher/chat", /\/teacher\/chat/],
    ["/teacher/earnings", /\/teacher\/earnings/],
    ["/teacher/profile", /\/teacher\/profile/],
    ["/teacher/notifications", /\/teacher\/notifications/],
    ["/teacher/wallet", /\/teacher\/earnings/], // wallet is folded into earnings
    ["/profile", /\/profile/],
  ];

  for (const [path, expected] of pages) {
    test(`signed in: ${path} opens, stays signed in on refresh, and nothing returns a 5xx`, async ({ browser }) => {
      const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
      const page = await context.newPage();
      await watch(page);
      const before = serverErrors.length;

      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(expected, { timeout: 30_000 });
      await expect(page.locator("body")).not.toContainText("Application error");
      await expect(page.locator("main, [role=main], h1").first()).toBeVisible({ timeout: 30_000 });

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(expected);
      await expect(page.locator("body")).not.toContainText("Sign in as Teacher");

      expect(serverErrors.slice(before)).toEqual([]);
      await context.close();
    });
  }

  test("a teacher is kept out of the student area", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
    await expect(page).not.toHaveURL(/\/student\/dashboard/);
    await context.close();
  });

  test("a teacher is kept out of admin routes", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    const res = await page.request.get(`${BASE}/api/admin/teachers`);
    expect([401, 403]).toContain(res.status());
    await context.close();
  });

  test("the legacy /session/<booking> link for an unknown booking falls back to the teacher's sessions", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    await page.goto(`${BASE}/session/00000000-0000-4000-8000-000000000000`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/teacher\/sessions/, { timeout: 30_000 });
    await context.close();
  });

  test("an unknown class shows a clear refusal and a way out, not a crash", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    await page.goto(`${BASE}/live/00000000-0000-4000-8000-000000000000`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /join/i }).first().click({ timeout: 30_000 });
    await expect(page.locator("body")).toContainText(/could not be found|not found/i, { timeout: 30_000 });
    await expect(page.locator("body")).not.toContainText("Application error");
    await context.close();
  });

  test("another teacher's data is not reachable by guessing ids", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    const stranger = "00000000-0000-4000-8000-000000000000";
    for (const path of [`/api/teachers/chat/${stranger}`, `/api/live/${stranger}/status`, `/api/live/${stranger}/meter`]) {
      const res = await page.request.get(`${BASE}${path}`);
      expect([403, 404], `${path} -> ${res.status()}`).toContain(res.status());
    }
    const recording = await page.request.delete(`${BASE}/api/live/${stranger}/recording`);
    expect([403, 404]).toContain(recording.status());
    await context.close();
  });

  test("the profile endpoint refuses a teacher who claims to be a student or admin", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    for (const role of ["STUDENT", "ADMIN"]) {
      // Refused before anything is written, so this changes nothing.
      const res = await page.request.patch(`${BASE}/api/auth/profile`, {
        data: { name: "Role Probe", role, languageToLearn: "French", proficiencyLevel: "A1" },
      });
      expect([403, 404], `claiming ${role} -> ${res.status()}`).toContain(res.status());
    }
    await context.close();
  });

  test("signing out ends the session: the teacher pages ask for a login again", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.teacher-auth.json" });
    const page = await context.newPage();
    const out = await page.request.post(`${BASE}/api/auth/logout`);
    expect(out.status()).toBe(200);
    await page.goto(`${BASE}/teacher/dashboard`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/login/);
    await context.close();
  });

  test("the whole journey never produced a 5xx, and /api/auth/me was not hammered", async () => {
    expect(serverErrors).toEqual([]);
    // 12 navigations; a handful of /me calls each would be 36+. This is a loose ceiling, not a target.
    expect(meCalls.length).toBeLessThan(40);
  });
});
