import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  // Installed Chrome locally; the bundled Chromium in CI.
  use: { channel: process.env.CI ? undefined : "chrome" },
});
