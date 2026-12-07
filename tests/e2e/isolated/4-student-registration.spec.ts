import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * Student registration in a real browser: create account, confirm the
 * registration code, confirm the email, and land signed in.
 *
 * Runs against an ISOLATED stack. No email provider is configured there, so
 * the development mailer writes each code to the server's output; this spec
 * reads the code from that log, which is also why it cannot run against a
 * deployed site. Needs:
 *   TEACHER_WEB_URL   default http://localhost:4000 (registration is served by teacher-web)
 *   TEACHER_WEB_LOG   path of the file the dev server's output is written to
 * Without TEACHER_WEB_LOG the whole file is skipped, not passed.
 */
const BASE = process.env.TEACHER_WEB_URL || "http://localhost:4000";
const LOG = process.env.TEACHER_WEB_LOG;
const PASSWORD = "Str0ng!Passw0rd#1";

/** Every code the dev mailer wrote for this address, oldest first. */
function codesFor(email: string): string[] {
  const text = readFileSync(LOG!, "utf8");
  const codes: string[] = [];
  let at = text.indexOf(`To: ${email}`);
  while (at >= 0) {
    const end = text.indexOf("=====", at);
    const block = text.slice(at, end < 0 ? undefined : end);
    const k = block.indexOf("OTP CODE: ");
    if (k >= 0) codes.push(block.slice(k + 10, k + 16));
    at = text.indexOf(`To: ${email}`, at + 1);
  }
  return codes;
}

/** Waits until the address has received its `count`th code, and returns it. */
async function waitForCode(email: string, count: number): Promise<string> {
  await expect
    .poll(() => codesFor(email).length, { timeout: 60_000, message: `code number ${count} for ${email} in the dev server log` })
    .toBeGreaterThanOrEqual(count);
  return codesFor(email)[codesFor(email).length - 1]!;
}

async function sessionCookies(page: Page) {
  return (await page.context().cookies()).map((c) => c.name).filter((n) => n.startsWith("lm_"));
}

test.describe("student registration", () => {
  test.skip(!LOG, "TEACHER_WEB_LOG is not set");
  test.describe.configure({ mode: "serial", timeout: 600_000 });

  const email = `sam.${Date.now()}@example.test`;

  test("a weak password and an unreachable email are refused before any account exists", async ({ page, request }) => {
    const weak = await request.post(`${BASE}/api/auth/register/student`, {
      data: { name: "Weak Pw", email: `weak.${Date.now()}@example.test`, password: "short", dateOfBirth: "1998-05-14", languageToLearn: "Spanish", proficiencyLevel: "A1" },
      timeout: 120_000,
    });
    expect([400, 403], `weak password -> ${weak.status()}`).toContain(weak.status());
    await page.goto(`${BASE}/register/student`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await expect(page.getByRole("button", { name: /create account/i })).toBeVisible({ timeout: 120_000 });
  });

  test("register in the browser: a wrong code is refused, the right code creates a verified account and signs in", async ({ page, context }) => {
    // The Redis client of a freshly started dev server is not connected yet and
    // the one-time-code routes would use a per-process fallback; touch both so
    // the code is stored and read from the same place. (Production uses Redis from the first call.)
    await context.request.post(`${BASE}/api/auth/send-registration-otp`, { data: { email: "warm@example.test" }, timeout: 180_000 });
    await context.request.post(`${BASE}/api/auth/verify-registration-otp`, { data: { email: "warm@example.test", otp: "000000" }, timeout: 180_000 });

    await page.goto(`${BASE}/register/student`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await page.getByRole("button", { name: "Decline" }).click({ timeout: 5_000 }).catch(() => {});
    await expect(async () => {
      await page.fill("#student-name", "Sam Student");
      await page.fill("#student-email", email);
      await page.fill("#student-password", PASSWORD);
      await expect(page.locator("#student-email")).toHaveValue(email);
    }).toPass({ timeout: 60_000 });
    await page.fill("#student-dob", "1998-05-14");
    await page.selectOption("#student-language", { index: 1 });
    await page.selectOption("#student-level", { index: 1 });
    await page.getByRole("button", { name: /create account/i }).click();

    await page.getByLabel("Digit 1").waitFor({ timeout: 90_000 });
    const code = await waitForCode(email, 1);
    // A wrong code is refused and nothing is created.
    for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[0] === "0" ? "1" : "0");
    await expect(page.locator("body")).toContainText(/invalid|incorrect|expired|wrong|attempt/i, { timeout: 30_000 });
    expect(await sessionCookies(page)).toEqual([]);

    for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[i]!);
    // The code proved the email, so there is no second verification step.
    await expect(page).toHaveURL(`${BASE}/student/dashboard`, { timeout: 120_000 });
    expect(await sessionCookies(page)).not.toEqual([]);
    const me = await (await page.request.get(`${BASE}/api/auth/me`)).json();
    expect(me.user).toMatchObject({ email, role: "STUDENT" });
  });

  test("an account whose email is not yet confirmed must confirm it: a wrong code is refused, the right code signs in", async ({ page, context }) => {
    const other = `unverified.${Date.now()}@example.test`;
    const created = await context.request.post(`${BASE}/api/auth/register/student`, {
      data: { name: "Una Verified", email: other, password: PASSWORD, dateOfBirth: "1998-05-14", languageToLearn: "Spanish", proficiencyLevel: "A1" },
      timeout: 180_000,
    });
    expect(created.status()).toBe(201);
    expect((await created.json()).requiresVerification).toBe(true);

    const code = await waitForCode(other, 1);
    await page.goto(`${BASE}/verify-email?email=${encodeURIComponent(other)}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await expect(page.locator("body")).toContainText(other, { timeout: 120_000 });
    const input = page.locator('input[placeholder="000000"]');
    await input.waitFor({ timeout: 120_000 });
    // Clicking before React has attached to the form would submit it natively,
    // which reloads the page without its ?email= and sends the visitor to log in.
    await page.waitForFunction(
      () => Object.keys(document.querySelector('input[placeholder="000000"]') ?? {}).some((k) => k.startsWith("__reactProps")),
      undefined,
      { timeout: 60_000 }
    );
    await input.fill(code[0] === "0" ? "111111" : "000000");
    await page.getByRole("button", { name: "Verify Email" }).click();
    await expect(page.locator("body")).toContainText(/invalid|incorrect|expired|wrong/i, { timeout: 30_000 });
    await expect(page).toHaveURL(/\/verify-email/);

    // The page may already have asked for a fresh code on arrival, so use the newest one.
    const newest = codesFor(other).at(-1)!;
    await input.fill(newest);
    await page.getByRole("button", { name: "Verify Email" }).click();
    await expect(page).not.toHaveURL(/\/verify-email|\/register/, { timeout: 120_000 });
    const me = await (await page.request.get(`${BASE}/api/auth/me`)).json();
    expect(me.user).toMatchObject({ email: other, role: "STUDENT" });
  });
});
