import { expect, type Page } from "@playwright/test";

export const SECTIONS = [
  "Overview", "Realtime", "Traffic", "Behavior", "Conversions", "Audience", "Replays", "Technology",
  "Performance", "Errors", "Monitoring", "Reports", "Dashboards", "Alerts", "Annotations", "Team and sharing", "Settings", "Admin",
];

/** Waits for the section heading and for every skeleton to be replaced. */
export async function settled(page: Page, section: string) {
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(`^${section}`) })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
}

export const metric = (page: Page, label: string) => page.locator(`[data-metric="${label}"] dd`).first();
