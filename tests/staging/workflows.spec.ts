/**
 * End-to-end workflows through the real UI of the production builds, checked
 * against what each one wrote to the database. Needs a freshly seeded staging
 * database (node tooling/staging/setup.mjs) and the three apps running.
 *
 * In order, sharing one database:
 *   1. admin signs in (and sets up mandatory 2FA on a fresh database)
 *   2. admin approves a pending teacher, who then appears in discovery
 *   3. student signs in, books a class: coins are held
 *   4. student cancels it: the hold is released, every coin is back
 *   5. student books again; admin rejects the teacher: the open booking is
 *      cancelled and refunded automatically
 *   6. cron endpoints refuse calls without the secret, run with it
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ACCOUNTS, PASSWORD, URLS, adminLogin, studentLogin } from "./helpers";
import { coins, db, slotInDays, userId } from "./db";

test.describe.configure({ mode: "serial" });
test.afterAll(() => db.$disconnect());

const START_COINS = 5000;

test("1. admin signs in, through 2FA setup on a fresh database", async ({ page }) => {
  await adminLogin(page);
  await expect(page).toHaveURL(`${URLS.admin}/`);
  await expect(page.getByText(/Pending approvals/i).first()).toBeVisible();
  const admin = await db.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } });
  expect(admin.totpEnabled).toBe(true);
});

test("1b. a newly invited admin changes the temporary password, then sets up 2FA", async ({ page }) => {
  const email = "staging-newadmin@example.test";
  const newPassword = "Fresh#Admin2026pass";
  await page.goto(`${URLS.admin}/login`);
  await page.locator("#admin-email").fill(email);
  await page.locator("#admin-password").fill(PASSWORD);
  await page.getByRole("button", { name: /Continue to admin portal/i }).click();

  // Straight to the forced password change, rendered (not a blank page).
  await page.waitForURL(/\/settings\/change-password/);
  await page.locator("#currentPassword").fill(PASSWORD);
  await page.locator("#newPassword").fill(newPassword);
  await page.locator("#confirmPassword").fill(newPassword);
  await page.getByRole("button", { name: /Update password/i }).click();
  await expect(page.getByText(/Password updated successfully/i)).toBeVisible();

  // Then on to mandatory 2FA setup, which must also render.
  await page.waitForURL(/\/settings\/two-factor/, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: /Set up two-factor authentication/i })).toBeVisible();

  const admin = await db.adminUser.findUniqueOrThrow({ where: { email } });
  expect(admin.mustChangePassword).toBe(false);
});

test("2. admin approves a pending teacher, who then shows up for students", async ({ page, request }) => {
  await adminLogin(page);
  // From the dashboard, through the sidebar and the pending tab, as an admin would.
  await page.getByRole("link", { name: /^Teachers$/ }).first().click();
  await page.getByRole("link", { name: /Pending approval/i }).click();
  const row = page.getByRole("row", { name: /Pending Teacher 1/i });
  await row.getByRole("link", { name: /Review profile/i }).click();
  await expect(page.getByRole("heading", { name: /Pending Teacher 1/i }).first()).toBeVisible();
  await page.getByRole("button", { name: /Approve Teacher/i }).click();

  const teacherId = await userId("staging-pending-1@example.test");
  await expect
    .poll(async () => (await db.teacherProfile.findUniqueOrThrow({ where: { userId: teacherId } })).status)
    .toBe("APPROVED");

  // The decision is audited, attributed to the admin who made it.
  const adminId = await userId(ACCOUNTS.admin);
  await expect.poll(() => db.adminAuditLog.count({ where: { eventType: "TEACHER_STATUS_APPROVED", adminId } })).toBe(1);

  const res = await request.get(`${URLS.student}/api/v1/teachers?search=Pending%20Teacher%201`);
  expect(res.ok()).toBe(true);
  expect(JSON.stringify(await res.json())).toContain("Pending Teacher 1");
});

async function bookWithStagingTeacher(page: import("@playwright/test").Page, daysAhead: number) {
  const teacherId = await userId(ACCOUNTS.teacher);
  await page.goto(`${URLS.student}/teacher/${teacherId}/book`);
  await expect(page.getByRole("heading", { name: /Book a Class/i })).toBeVisible();
  await page.getByLabel(/Select Start Time/i).fill(slotInDays(daysAhead));
  await page.getByRole("button", { name: /Confirm Booking/i }).click();
  await expect(page.getByRole("heading", { name: /Class Booked!/i })).toBeVisible();
  return teacherId;
}

test("3. student signs in and books a class: coins are held", async ({ page }) => {
  expect(await coins(ACCOUNTS.student)).toEqual({ balance: START_COINS, held: 0 });

  await studentLogin(page);
  await expect(page).toHaveURL(/\/dashboard/);
  const teacherId = await bookWithStagingTeacher(page, 3);

  const booking = await db.booking.findFirstOrThrow({
    where: { studentId: await userId(ACCOUNTS.student), teacherId, status: { not: "CANCELLED" } },
    include: { sessions: true },
  });
  expect(booking.sessions).toHaveLength(1);
  // A hold moves the price (an hour at ₹500 = 500 coins) from spendable to held.
  expect(await coins(ACCOUNTS.student)).toEqual({ balance: START_COINS - 500, held: 500 });
});

test("4. student cancels the class: every coin comes back", async ({ page }) => {
  await studentLogin(page);
  await page.goto(`${URLS.student}/classes`);
  await page.getByRole("button", { name: /^Cancel$/ }).first().click();
  await expect(page.getByRole("dialog", { name: /Cancel this class\?/i })).toBeVisible();
  await page.getByRole("button", { name: /Cancel class/i }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  const studentId = await userId(ACCOUNTS.student);
  await expect.poll(() => db.booking.count({ where: { studentId, status: "CANCELLED" } })).toBe(1);
  expect(await coins(ACCOUNTS.student)).toEqual({ balance: START_COINS, held: 0 });

  // Double-submitting the cancel must not refund twice.
  const booking = await db.booking.findFirstOrThrow({ where: { studentId, status: "CANCELLED" } });
  const again = await page.request.post(`${URLS.student}/api/students/classes/${booking.id}/cancel`, {
    headers: { origin: URLS.student },
  });
  expect(again.status()).toBe(400);
  expect(await coins(ACCOUNTS.student)).toEqual({ balance: START_COINS, held: 0 });
});

test("5. admin rejects a teacher with an open booking: it is cancelled and refunded", async ({ page, browser }) => {
  await studentLogin(page);
  const teacherId = await bookWithStagingTeacher(page, 4);
  expect(await coins(ACCOUNTS.student)).toEqual({ balance: START_COINS - 500, held: 500 });

  const adminPage = await (await browser.newContext()).newPage();
  await adminLogin(adminPage);
  await adminPage.goto(`${URLS.admin}/teachers/${teacherId}`);
  await adminPage.getByRole("button", { name: /Reject \/ Suspend/i }).click();

  await expect
    .poll(async () => (await db.teacherProfile.findUniqueOrThrow({ where: { userId: teacherId } })).status)
    .toBe("REJECTED");
  const studentId = await userId(ACCOUNTS.student);
  await expect.poll(() => db.booking.count({ where: { studentId, teacherId, status: { not: "CANCELLED" } } })).toBe(0);
  expect(await coins(ACCOUNTS.student)).toEqual({ balance: START_COINS, held: 0 });
});

test("6. cron endpoints refuse calls without the secret and run with it", async ({ request }) => {
  const secrets = JSON.parse(readFileSync(join(__dirname, "..", "..", "tooling", "staging", ".secrets.json"), "utf8")) as { CRON_SECRET: string; MONITORING_API_KEY: string };
  for (const path of ["reconcile-sessions", "reconcile-payments", "erase-accounts"]) {
    const url = `${URLS.student}/api/cron/${path}`;
    expect((await request.get(url)).status(), `${path} without a secret`).toBe(401);
    expect((await request.get(url, { headers: { authorization: "Bearer wrong" } })).status(), `${path} wrong secret`).toBe(401);
    const ok = await request.get(url, { headers: { authorization: `Bearer ${secrets.CRON_SECRET}` } });
    expect(ok.status(), `${path} with the secret`).toBe(200);
  }

  const monitoring = `${URLS.teacher}/api/monitoring`;
  expect((await request.get(monitoring)).status()).toBe(401);
  const healthy = await request.get(monitoring, { headers: { authorization: `Bearer ${secrets.MONITORING_API_KEY}` } });
  expect(healthy.status()).toBe(200);
  expect(healthy.headers()["cache-control"]).toBe("no-store");
});
