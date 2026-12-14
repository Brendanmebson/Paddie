import { expect, test, type Page } from "@playwright/test";
import { metric, SECTIONS, settled } from "../helpers";

let problems: string[];

test.beforeEach(({ page }) => {
  problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
});

// Catches script errors and Content Security Policy violations in every test.
test.afterEach(() => expect(problems).toEqual([]));

const nav = (page: Page) => page.getByRole("navigation", { name: "Sections" });

test("every sidebar section routes and renders", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  for (const section of SECTIONS) {
    await nav(page).getByRole("link", { name: section, exact: true }).click();
    // The address is the first word of the name: "Team and sharing" is at /team.
    await expect(page).toHaveURL(new RegExp(`/${section.toLowerCase().split(" ")[0]}`));
    await settled(page, section);
    await expect(nav(page).getByRole("link", { name: section, exact: true })).toHaveAttribute("aria-current", "page");
  }
});

test("switching projects changes the data", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  const before = await metric(page, "Sessions").innerText();

  await page.getByRole("button", { name: /^Project:/ }).click();
  await page.getByPlaceholder("Filter projects").fill("atlas");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/project=atlas/);
  await settled(page, "Overview");
  await expect(metric(page, "Sessions")).not.toHaveText(before);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("atlasdocs.example");
});

test("changing the date range changes the data", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  const before = await metric(page, "Pageviews").innerText();

  await page.getByRole("button", { name: "Date range: Last 30 days" }).click();
  await page.getByRole("button", { name: "Last 7 days" }).click();

  await expect(page).toHaveURL(/range=7d/);
  await settled(page, "Overview");
  await expect(metric(page, "Pageviews")).not.toHaveText(before);

  await page.getByRole("switch", { name: "Compare" }).click();
  await expect(page).toHaveURL(/compare=previous/);
  await settled(page, "Overview");
  await expect(page.getByText("Previous period").first()).toBeVisible();
});

test("search opens from the keyboard and finds projects, pages and sections", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  await page.keyboard.press("/");
  const input = page.getByPlaceholder(/Search, or type a path/);
  await expect(input).toBeFocused();

  await input.fill("harbor");
  await expect(page.getByRole("option", { name: /Harbor Clinic/ })).toBeVisible();
  await input.fill("retention");
  await expect(page.getByRole("option", { name: /Retention/ })).toBeVisible();
  await input.fill("/checkout");
  await expect(page.getByLabel("Statistics for /checkout")).toContainText("Views");
  await expect(page.getByRole("option", { name: "/checkout", exact: true })).toBeVisible();

  await input.fill("errors");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/errors/);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("group", { name: "Recent" })).toBeVisible();
});

test("adding a project validates input, then shows the install snippet", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  await page.getByRole("button", { name: "Add project" }).click();
  const dialog = page.getByRole("dialog", { name: "Add project" });

  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog.getByText("Enter a project name.")).toBeVisible();
  await expect(dialog.getByText("Enter the site's domain.")).toBeVisible();

  await dialog.getByLabel("Name").fill("Field Notes");
  await dialog.getByLabel("Domain").fill("fieldnotes.example");
  await dialog.getByLabel("Domain").blur();
  await expect(dialog.getByLabel("Allowed origins")).toHaveValue("https://fieldnotes.example");
  await dialog.getByRole("button", { name: "Create project" }).click();

  const install = page.getByRole("dialog", { name: "Install the tracker" });
  await expect(install.locator("code")).toContainText('data-key="pk_live_');
  await install.getByRole("button", { name: "Verify installation" }).click();
  await expect(install.getByText(/No events yet/)).toBeVisible();
  await install.getByRole("button", { name: "Open project" }).click();

  await settled(page, "Overview");
  await expect(page.getByText("Waiting for the first event from fieldnotes.example")).toBeVisible();
});

test("charts offer a table view and CSV and PNG export", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  const chart = page.getByRole("region", { name: "Sessions over time" });
  await chart.getByRole("button", { name: /as a table/ }).click();
  await expect(chart.getByRole("columnheader", { name: "Period" })).toBeVisible();

  for (const format of ["CSV", "PNG"]) {
    const download = page.waitForEvent("download");
    await chart.getByRole("button", { name: `Export Sessions over time as ${format}` }).click();
    expect((await download).suggestedFilename()).toBe(`sessions-over-time.${format.toLowerCase()}`);
  }
});

test("the theme choice persists and the skip link is the first tab stop", async ({ page }) => {
  await page.goto("/overview");
  await settled(page, "Overview");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the layout fits a phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const section of ["Overview", "Behavior", "Settings"]) {
    await page.goto(`/${section.toLowerCase()}`);
    await settled(page, section);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  await page.getByRole("button", { name: "Open sections menu" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Admin" })).toBeVisible();
});
