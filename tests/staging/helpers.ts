/**
 * Shared helpers for the staging suite (tests/staging). Runs against the
 * three apps started on the local staging stack; see tooling/staging/README.md.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { generate } from "otplib";

export const URLS = {
  teacher: process.env.TEACHER_WEB_URL ?? "http://localhost:3000",
  admin: process.env.ADMIN_URL ?? "http://localhost:3001",
  student: process.env.STUDENT_WEB_URL ?? "http://localhost:3002",
};

export const PASSWORD = "Staging#2026pass";
export const ACCOUNTS = {
  admin: "staging-admin@example.test",
  student: "staging-student@example.test",
  teacher: "staging-teacher@example.test",
};

/** The admin's TOTP secret, kept between runs once 2FA has been set up. */
const totpFile = join(__dirname, ".admin-totp.json");

function savedSecret(): string | null {
  if (!existsSync(totpFile)) return null;
  return (JSON.parse(readFileSync(totpFile, "utf8")) as { secret: string }).secret;
}

export async function totpCode(secret: string): Promise<string> {
  return generate({ secret });
}

/**
 * Sign in to the admin panel as the staging Super Admin. On a fresh database
 * the panel sends the admin to set up 2FA first; this goes through that real
 * flow (read the manual key, enter a generated code) and saves the secret for
 * later sign-ins.
 */
export async function adminLogin(page: Page): Promise<void> {
  await page.goto(`${URLS.admin}/login`);
  await page.locator("#admin-email").fill(ACCOUNTS.admin);
  await page.locator("#admin-password").fill(PASSWORD);
  await page.getByRole("button", { name: /Continue to admin portal/i }).click();

  const totpInput = page.locator("#admin-totp");
  const outcome = await Promise.race([
    totpInput.waitFor({ state: "visible", timeout: 30_000 }).then(() => "totp" as const),
    page.waitForURL(/\/settings\/two-factor/, { timeout: 30_000 }).then(() => "setup" as const),
  ]);

  if (outcome === "totp") {
    const secret = savedSecret();
    if (!secret) throw new Error("Admin has 2FA on but no saved secret: reseed staging (node tooling/staging/setup.mjs).");
    // Codes are single-use (replay protection), so a second sign-in inside the
    // same 30 s step must wait for the next code, as a person would.
    for (let attempt = 0; attempt < 2; attempt++) {
      await totpInput.fill(await totpCode(secret));
      await page.getByRole("button", { name: /Verify & sign in/i }).click();
      const done = await page
        .waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 10_000 })
        .then(() => true, () => false);
      if (done) return;
      await expect(page.getByText(/already been used/i)).toBeVisible();
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 1_000);
    }
    throw new Error("Admin 2FA sign-in did not complete.");
  }

  const setupButton = page.getByRole("button", { name: /Set up two-factor authentication/i });
  // Builds from before the landing-path fix render this page blank after the
  // login redirect. Only the "before" timing run may reload past that; the
  // suite itself must see the page work first time.
  if (process.env.ALLOW_BLANK_2FA_RELOAD === "1" && !(await setupButton.isVisible({ timeout: 5_000 }).catch(() => false))) {
    await page.reload();
  }
  await setupButton.click();
  const key = page.locator("p.font-mono");
  await expect(key).toBeVisible();
  const secret = (await key.innerText()).replace(/\s/g, "");
  await page.locator("#code").fill(await totpCode(secret));
  await page.getByRole("button", { name: /Turn on two-factor authentication/i }).click();
  await expect(page.getByText(/Save your backup codes/i)).toBeVisible();
  writeFileSync(totpFile, JSON.stringify({ secret }));
  await page.getByRole("link", { name: /continue|dashboard|done/i }).first().click();
  await page.waitForURL((url) => !url.pathname.startsWith("/settings/two-factor"));
}

/** Sign in to student-web through its real login page. */
export async function studentLogin(page: Page, email = ACCOUNTS.student): Promise<void> {
  await page.goto(`${URLS.student}/login`);
  await page.getByLabel(/email/i).first().fill(email);
  await page.getByLabel(/password/i).first().fill(PASSWORD);
  await page.getByRole("button", { name: /^(sign in|log in|login|continue)/i }).first().click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
  await answerCookieBanner(page);
}

/** Answer the cookie banner as a visitor would, so it stops covering the page's bottom edge. */
export async function answerCookieBanner(page: Page): Promise<void> {
  const decline = page.getByRole("button", { name: /^Decline$/ });
  if (await decline.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await decline.click();
    await expect(decline).toBeHidden();
  }
}
