import { test } from "@playwright/test";
import { SECTIONS, settled } from "../helpers";

for (const theme of ["light", "dark"]) {
  for (const section of SECTIONS) {
    test(`${section} ${theme}`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "paddie-theme", value: theme, url: baseURL! }]);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/${section.toLowerCase()}?compare=previous`);
      await settled(page, section);
      // Charts draw on a canvas after their data arrives.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: 1440, height: Math.max(900, height) });
      await page.waitForTimeout(900);
      await page.screenshot({ path: `../../docs/screenshots/${section.toLowerCase()}-${theme}.png`, animations: "disabled" });
    });
  }
}
