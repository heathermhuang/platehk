import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 18280);
const BASE_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${PORT}`;

export default defineConfig({
  // Generated auction data can exceed the reporter's string limit. Keep CI
  // commit metadata, but do not collect the entire Git patch for reports.
  captureGitInfo: { diff: false },
  testDir: "./e2e",
  fullyParallel: false,
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    baseURL: BASE_URL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `python3 scripts/build_cloudflare_public.py -- node scripts/local_worker_dev.mjs --host 127.0.0.1 --port ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
        timeout: 120_000,
      },
  projects: [
    {
      name: "chromium-desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1366, height: 900 },
      },
    },
    {
      name: "chromium-mobile",
      use: {
        ...devices["Pixel 7"],
      },
    },
    {
      name: "webkit-desktop",
      testMatch: ["**/contact-unlock.spec.mjs", "**/design-consistency.spec.mjs", "**/browser-compatibility.spec.mjs", "**/search-layout.spec.mjs"],
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1366, height: 900 },
      },
    },
    {
      name: "webkit-mobile",
      testMatch: ["**/contact-unlock.spec.mjs", "**/design-consistency.spec.mjs", "**/browser-compatibility.spec.mjs", "**/search-layout.spec.mjs"],
      use: { ...devices["iPhone 13"] },
    },
  ],
});
