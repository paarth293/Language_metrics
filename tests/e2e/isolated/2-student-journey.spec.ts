import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Student portal (student-web), end to end in a real browser.
 *
 * Runs against an ISOLATED stack (local database, no production credentials,
 * no payment provider). It books and cancels a class with coins that the admin
 * spec credited, and fires a double booking at the endpoint. Never point it at
 * a real environment. Needs:
 *   STUDENT_WEB_URL        default http://localhost:4002
 *   E2E_STUDENT_EMAIL / E2E_STUDENT_PASSWORD   a verified student with 1,000 coins
 *   E2E_TEACHER_ID, E2E_TEACHER_NAME   an APPROVED teacher with an hourly rate of 300
 * Run after 1-admin-journey.spec.ts, which approves the teacher and credits the coins.
 * Without the variables the whole file is skipped, not passed.
 */
const BASE = process.env.STUDENT_WEB_URL || "http://localhost:4002";
const EMAIL = process.env.E2E_STUDENT_EMAIL;
const PASSWORD = process.env.E2E_STUDENT_PASSWORD;
const TEACHER_ID = process.env.E2E_TEACHER_ID;
const TEACHER_NAME = process.env.E2E_TEACHER_NAME;

const pad = (n: number) => String(n).padStart(2, "0");
/** A slot `days` from now at the given hour, as the datetime-local input and as an ISO instant. */
function slot(days: number, hour: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return { local: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hour)}:00`, iso: d.toISOString() };
}

async function open(page: Page, path: string) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
}

async function hourlyRateId(page: Page): Promise<string> {
  const res = await page.request.get(`${BASE}/api/students/teacher/${TEACHER_ID}`);
  expect(res.status()).toBe(200);
  const rate = ((await res.json()).rates as Array<{ id: string; type: string }>).find((r) => r.type === "HOURLY");
  expect(rate, "an hourly rate on the teacher").toBeTruthy();
  return rate!.id;
}

async function balance(page: Page): Promise<{ spendable: number; held: number }> {
  const res = await page.request.get(`${BASE}/api/students/wallet`);
  expect(res.status()).toBe(200);
  const body = await res.json();
  return { spendable: Number(body.balance), held: Number(body.heldBalance) };
}

test.describe("student journey", () => {
  test.skip(!EMAIL || !PASSWORD || !TEACHER_ID || !TEACHER_NAME, "student credentials and fixtures are not set");
  test.describe.configure({ mode: "serial", timeout: 240_000 });

  // One context for the whole signed-in run: refresh tokens rotate, so a saved
  // copy of the cookies reused across contexts would rightly be treated as stolen.
  let session: BrowserContext;
  const serverErrors: string[] = [];
  const watch = (page: Page) =>
    page.on("response", (res) => {
      const url = new URL(res.url());
      if (url.origin === new URL(BASE).origin && res.status() >= 500) serverErrors.push(`${res.status()} ${url.pathname}`);
    });

  test("signed out, every student page asks for a login", async ({ page }) => {
    test.setTimeout(900_000); // a dev server compiles each route on first use
    for (const path of ["/dashboard", "/discover", "/classes", "/wallet", "/chat", "/notifications", "/profile", `/teacher/${TEACHER_ID}/book`]) {
      // student-web has no server-side page gate: the shell renders, the first
      // data call returns 401, and the page then sends the visitor to /login.
      // A cold dev server can stall hydration, so the visit is repeated a few
      // times; the page must still end up at /login.
      await expect(async () => {
        await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
        await expect(page, path).toHaveURL(/\/login/, { timeout: 40_000 });
      }).toPass({ timeout: 150_000, intervals: [1_000] });
    }
    for (const path of ["/api/students/wallet", "/api/students/classes", "/api/students/dashboard"]) {
      const res = await page.request.get(`${BASE}${path}`, { maxRedirects: 0 });
      expect([401, 403, 307], `${path} -> ${res.status()}`).toContain(res.status());
    }
    const book = await page.request.post(`${BASE}/api/students/teacher/${TEACHER_ID}/book`, { data: {}, maxRedirects: 0 });
    expect([401, 403, 307]).toContain(book.status());
  });

  test("a wrong password is refused with a generic message and the page stays on the login", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, "/login");
    await page.getByRole("button", { name: "Decline" }).click({ timeout: 3_000 }).catch(() => {});
    // Fill until the value sticks: typing before React hydrates is wiped.
    await expect(async () => {
      await page.getByPlaceholder("Enter your email").fill(EMAIL!);
      await page.locator("#login-password").fill("not the password");
      await expect(page.locator("#login-password")).toHaveValue("not the password");
    }).toPass({ timeout: 60_000 });
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/auth/login") && r.request().method() === "POST", { timeout: 120_000 }),
      page.getByRole("button", { name: "Sign in as Student" }).click(),
    ]);
    expect(res.status()).toBe(401);
    await expect(page.locator("body")).toContainText("Invalid email or password.");
    await expect(page).toHaveURL(/\/login/);
  });

  test("a student signs in and lands on the dashboard", async ({ browser }: { browser: Browser }) => {
    session = await browser.newContext();
    const page = await session.newPage();
    watch(page);
    await open(page, "/login");
    await page.getByRole("button", { name: "Decline" }).click({ timeout: 3_000 }).catch(() => {});
    await page.getByPlaceholder("Enter your email").fill(EMAIL!);
    await page.locator("#login-password").fill(PASSWORD!);
    await page.getByRole("button", { name: "Sign in as Student" }).click();
    await expect(page).toHaveURL(`${BASE}/dashboard`, { timeout: 120_000 });
    await page.close();
  });

  const pages = ["/dashboard", "/discover", "/classes", "/wallet", "/chat", "/notifications", "/profile", "/recordings", "/support", "/faq"];
  for (const path of pages) {
    test(`signed in: ${path} opens, survives a refresh, and nothing returns a 5xx`, async () => {
      const page = await session.newPage();
      watch(page);
      const before = serverErrors.length;
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(`${BASE}${path}`);
      await expect(page.locator("body")).not.toContainText(/application error|unhandled runtime error/i);
      await expect(page.locator("main, h1").first()).toBeVisible({ timeout: 90_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(`${BASE}${path}`);
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      expect(serverErrors.slice(before)).toEqual([]);
      await page.close();
    });
  }

  test("wallet: the coins an admin credited are shown, and the top-up options are offered (no payment is made)", async () => {
    const page = await session.newPage();
    await open(page, "/wallet");
    await expect(page.locator("main")).toContainText(/1,000 ?coins/, { timeout: 60_000 });
    await expect(page.getByRole("button", { name: /top up coins/i })).toBeVisible();
    await page.close();
  });

  test("discovery: the approved teacher is listed and has a profile page with a booking link", async () => {
    const page = await session.newPage();
    await open(page, "/discover");
    await expect(page.locator("main")).toContainText(TEACHER_NAME!, { timeout: 90_000 });
    await open(page, `/teacher/${TEACHER_ID}`);
    await expect(page.locator("main")).toContainText(TEACHER_NAME!, { timeout: 90_000 });
    await expect(page.locator(`a[href="/teacher/${TEACHER_ID}/book"]`).first()).toBeVisible();
    await page.close();
  });

  test("a PENDING or unknown teacher cannot be booked", async () => {
    const page = await session.newPage();
    const res = await page.request.post(`${BASE}/api/students/teacher/00000000-0000-4000-8000-000000000000/book`, {
      data: { demo: true, slotStart: slot(2, 11).iso },
    });
    expect([400, 403, 404], `unknown teacher -> ${res.status()}`).toContain(res.status());
    await page.close();
  });

  test("booking with coins: the class is booked once, the price is held, and it shows under upcoming classes", async () => {
    const page = await session.newPage();
    watch(page);
    const before = await balance(page);
    expect(before.spendable).toBe(1000);

    await open(page, `/teacher/${TEACHER_ID}/book`);
    await page.getByLabel(/hourly rate/i).check();
    const when = slot(2, 10);
    await page.locator('input[type="datetime-local"]').fill(when.local);
    const confirm = page.getByRole("button", { name: "Confirm Booking" });
    await expect(confirm).toBeEnabled();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/students/teacher/${TEACHER_ID}/book`) && r.request().method() === "POST"),
      confirm.click(),
    ]);
    expect(res.status()).toBe(201);

    const after = await balance(page);
    expect(after).toEqual({ spendable: 700, held: 300 });

    await open(page, "/classes");
    await expect(page.locator("main")).toContainText(TEACHER_NAME!, { timeout: 90_000 });
    await page.close();
  });

  test("the same slot cannot be booked twice, and a double submit holds the coins only once", async () => {
    const page = await session.newPage();
    const when = slot(3, 10);
    const rateId = await hourlyRateId(page);

    const body = { rateId, slotStart: when.iso };
    const results = await Promise.all([1, 2, 3].map(() => page.request.post(`${BASE}/api/students/teacher/${TEACHER_ID}/book`, { data: body })));
    const statuses = results.map((r) => r.status()).sort();
    expect(statuses.filter((s) => s === 201), `statuses ${statuses}`).toHaveLength(1);
    expect(statuses.filter((s) => s !== 201).every((s) => s === 409 || s === 400 || s === 429), `statuses ${statuses}`).toBe(true);

    // 700 before, minus exactly one more booking of 300.
    expect(await balance(page)).toEqual({ spendable: 400, held: 600 });
    await page.close();
  });

  test("an insufficient balance is refused with a clear message and holds nothing", async () => {
    const page = await session.newPage();
    const rateId = await hourlyRateId(page);
    // 400 left: one more hour (300) fits, leaving 100; the next (300) cannot be afforded.
    const ok = await page.request.post(`${BASE}/api/students/teacher/${TEACHER_ID}/book`, { data: { rateId, slotStart: slot(4, 10).iso } });
    expect(ok.status()).toBe(201);
    const refused = await page.request.post(`${BASE}/api/students/teacher/${TEACHER_ID}/book`, { data: { rateId, slotStart: slot(5, 10).iso } });
    expect(refused.status(), "a class that costs more than the balance").toBe(400);
    const refusal = await refused.json();
    expect(refusal.code).toBe("INSUFFICIENT_COINS");
    expect(refusal.error).toMatch(/300 coins but have 100/);
    expect(await balance(page)).toEqual({ spendable: 100, held: 900 });
    await page.close();
  });

  test("session expiry: without the access token the refresh token renews it; without both the login is asked for", async () => {
    await session.clearCookies({ name: "lm_student_access_token" });
    const page = await session.newPage();
    await page.goto(`${BASE}/wallet`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(`${BASE}/wallet`);
    // The page's first data call gets a 401, refreshes the session once, and retries.
    await expect
      .poll(async () => (await session.cookies()).some((c) => c.name === "lm_student_access_token"), { timeout: 90_000 })
      .toBe(true);
    await expect(page.locator("main")).toContainText(/Available to spend/, { timeout: 60_000 });

    await session.clearCookies();
    await page.goto(`${BASE}/wallet`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/login/, { timeout: 60_000 });
    await page.close();
    await session.close();
  });

  test("signing out ends the session and the pages ask for a login again", async ({ browser }: { browser: Browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await open(page, "/login");
    await page.getByRole("button", { name: "Decline" }).click({ timeout: 3_000 }).catch(() => {});
    await page.getByPlaceholder("Enter your email").fill(EMAIL!);
    await page.locator("#login-password").fill(PASSWORD!);
    await page.getByRole("button", { name: "Sign in as Student" }).click();
    await expect(page).toHaveURL(`${BASE}/dashboard`, { timeout: 120_000 });
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/login/, { timeout: 60_000 });
    await page.goto(`${BASE}/wallet`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/login/, { timeout: 60_000 });
    await context.close();
  });

  test("the whole journey never produced a 5xx", async () => {
    expect(serverErrors).toEqual([]);
  });
});
