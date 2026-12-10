import { defineConfig, devices } from "@playwright/test";

/**
 * Staging suite: real workflows against the three apps running on the local
 * staging stack (tooling/staging/README.md). Serial, because the workflows
 * share one seeded database.
 */
export default defineConfig({
  testDir: "./tests/staging",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report/staging", open: "never" }]],
  outputDir: "test-results/staging",
  use: {
    // Without these a missed selector waits until the whole test times out.
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
