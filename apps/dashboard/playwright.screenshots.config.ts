import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({ ...base, testDir: "e2e/screenshots", workers: 2, timeout: 90_000 });
