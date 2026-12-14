// The recorder in a real browser: what leaves the page must not contain what was written or typed on it.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const file = (name: string) => readFileSync(new URL(`../../dashboard/public/${name}`, import.meta.url), "utf8");

const PAGE = `<!doctype html><html><head><title>Secret title</title><meta name="author" content="Secret author"></head><body>
<!-- secret comment -->
<h1>Secret heading</h1>
<p data-paddie-unmask>Public words</p>
<a href="mailto:secret@example.test" title="secret tooltip">mail</a>
<a href="/account?token=secret-token#secret">account</a>
<img src="/secret.png" alt="secret person">
<div data-user="secret@example.test" data-state="open">x</div>
<input name="q" value="secret initial" placeholder="secret hint">
<input type="password" id="pw">
<button value="secret-value">Go</button>
<script defer src="/paddie.js" data-key="pk_live_test" data-api="/in"></script>
<script defer src="/paddie-replay.js" data-key="pk_live_test" data-api="/rec"></script>
</body></html>`;

// Headless Chrome says so in its name, and is ignored as a robot.
test.use({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120 Safari/537.36" });

test("records the page with everything written on it masked", async ({ page }) => {
  const chunks: string[] = [];
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/rec") chunks.push(route.request().postData() ?? "");
    if (path === "/rec" || path === "/in") return route.fulfill({ status: 204 });
    if (path.endsWith(".js")) return route.fulfill({ contentType: "text/javascript", body: file(path.slice(1)) });
    return route.fulfill({ contentType: "text/html", body: PAGE });
  });

  await page.goto("http://shop.test/?session=secret-query");
  await page.locator("#pw").fill("secret password");
  await page.locator("input[name=q]").fill("secret search");
  // A field is reported once it is left.
  await page.keyboard.press("Tab");
  // One change for each of the two fields that were typed into.
  await expect.poll(() => chunks.join("").split('"source":5').length - 1, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  const sent = chunks.join("");
  const first = JSON.parse(chunks[0]!);
  expect(first.key).toBe("pk_live_test");
  expect(first.session).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  expect(sent).not.toMatch(/secret/i);
  expect(sent).toContain("Public words");
  expect(sent).toContain('"data-state":"open"');
  expect(sent).toContain('"href":"http://shop.test/account"');
});
