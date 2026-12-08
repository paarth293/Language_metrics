// Logs in to a locally running admin panel and saves the session for audit captures.
// Credentials come from ADMIN_AUDIT_EMAIL / ADMIN_AUDIT_PASSWORD — never hardcode them.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");

const base = process.env.ADMIN_URL ?? "http://localhost:3001";
const email = process.env.ADMIN_AUDIT_EMAIL;
const password = process.env.ADMIN_AUDIT_PASSWORD;
const stateFile = process.argv[2];
const shot = process.argv[3];
if (!email || !password || !stateFile) {
  console.error("Need ADMIN_AUDIT_EMAIL, ADMIN_AUDIT_PASSWORD and a state file path argument");
  process.exit(2);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${base}/login`, { waitUntil: "networkidle" });
await page.fill("#admin-email", email);
await page.fill("#admin-password", password);
await page.click("button[type=submit]");
await page.waitForTimeout(6000);
console.log("after login url:", page.url());
console.log("totp visible:", await page.locator("#admin-totp").isVisible().catch(() => false));
console.log("alerts:", await page.locator("[role=alert]").allInnerTexts().catch(() => []));
if (shot) await page.screenshot({ path: shot, fullPage: false });
await ctx.storageState({ path: stateFile });
await browser.close();
