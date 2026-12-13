import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

// Locally the installed Chrome is used, because current Playwright ships no Chromium for macOS 13.
const channel = process.env.CI ? undefined : (process.env.PW_CHANNEL ?? "chrome");

export default defineConfig({
  testDir: "e2e/smoke",
  fullyParallel: true,
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { ...devices["Desktop Chrome"], channel, viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command: `pnpm build && pnpm start -p ${PORT}`, url: `http://localhost:${PORT}/overview`, reuseExistingServer: !process.env.CI, timeout: 180_000,
    // These tests cover the demo, even when a .env points at a real project.
    env: { NEXT_PUBLIC_PADDIE_DEMO: "1" },
  },
});
