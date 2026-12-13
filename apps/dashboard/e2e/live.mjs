// The Phase 2 acceptance test: sign in, then check the dashboard's figures for a known set of visits.
// Needs a local Supabase (`supabase start`). It creates a throwaway user and project, so never aim it at a hosted one.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const env = Object.fromEntries(
  execFileSync("supabase", ["status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    .split("\n")
    .flatMap((line) => {
      const match = /^(\w+)="?(.*?)"?$/.exec(line);
      return match ? [[match[1], match[2]]] : [];
    }),
);
const api = env.API_URL;
assert.match(api, /127\.0\.0\.1|localhost/, "this test only runs against a local Supabase");
const secret = env.SERVICE_ROLE_KEY;

async function call(path, body) {
  const response = await fetch(`${api}${path}`, {
    method: "POST",
    headers: { apikey: secret, authorization: `Bearer ${secret}`, "content-type": "application/json", "accept-profile": "paddie", "content-profile": "paddie", prefer: "return=representation" },
    body: JSON.stringify(body),
  });
  assert.ok(response.ok, `${path}: ${response.status} ${await response.clone().text()}`);
  return response.json();
}

// The known dataset: two visitors, three page views. One of the two left after a single short page.
const run = Date.now();
const email = `dashboard-${run}@example.test`;
const user = await call("/auth/v1/admin/users", { email, email_confirm: true });
const origin = "https://known.test";
const [project] = await call("/rest/v1/projects", { owner_id: user.id, name: "Known site", slug: `known-${run}`, primary_domain: "known.test", allowed_origins: [origin] });
const [key] = await call("/rest/v1/project_keys", { project_id: project.id });
const visit = (session, paths, referrer_host = null) =>
  call("/rest/v1/rpc/ingest", {
    p_key: key.write_key,
    p_origin: origin,
    p_session: `${session}-${run}`,
    p_visitor: null,
    p_client: { country: "Nigeria", device: "desktop", browser: "Chrome", os: "macOS" },
    p_events: paths.map((path) => ({ type: "pageview", at: new Date().toISOString(), path, referrer_host })),
  });
assert.equal(await visit("first", ["/", "/pricing"]), "ok");
assert.equal(await visit("second", ["/"], "google.com"), "ok");
// The first visitor also clicks a tagged button and scrolls halfway down.
const later = (type, name, properties) => ({ type, name, path: "/", at: new Date().toISOString(), properties });
assert.equal(
  await call("/rest/v1/rpc/ingest", {
    p_key: key.write_key,
    p_origin: origin,
    p_session: `first-${run}`,
    p_visitor: null,
    p_client: {},
    p_events: [later("click", "signup-button", { x: 156, y: 120, h: 4000 }), later("scroll", null, { depth: 50 })],
  }),
  "ok",
);

const port = 3200;
const base = `http://localhost:${port}`;
const cwd = fileURLToPath(new URL("..", import.meta.url));
const settings = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.ANON_KEY, NEXT_PUBLIC_PADDIE_DEMO: "0" };
execFileSync("pnpm", ["build"], { cwd, env: settings, stdio: "inherit" });
const server = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { cwd, env: settings, stdio: "inherit" });

let browser;
try {
  for (let i = 0; i < 100 && !(await fetch(`${base}/login`).catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 200));

  assert.equal((await fetch(`${base}/paddie.js`, { redirect: "manual" })).status, 200, "the tracker must load without signing in");
  const signedOut = await fetch(`${base}/overview`, { redirect: "manual" });
  assert.match(signedOut.headers.get("location") ?? "", /\/login$/, "the dashboard must require signing in");

  // The link a sign-in email would carry.
  const link = await call("/auth/v1/admin/generate_link", { type: "magiclink", email });
  browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));

  await page.goto(`${base}/auth/callback?token_hash=${link.hashed_token}`);
  await page.waitForURL(/\/overview/);

  const figure = async (label, expected) => {
    const value = page.locator(`[data-metric="${label}"] dd .num`).first();
    await value.waitFor();
    assert.equal(await value.getAttribute("title"), expected, label);
  };
  await page.goto(`${base}/overview?project=${project.id}&range=today`);
  await figure("Visitors", "2");
  await figure("Sessions", "2");
  await figure("Pageviews", "3");
  await figure("Bounce rate", "50.00%");
  await page.getByRole("cell", { name: "/pricing" }).waitFor();

  await page.goto(`${base}/traffic?project=${project.id}&range=30d`);
  await figure("Sessions", "2");
  await page.getByRole("cell", { name: "google.com" }).first().waitFor();
  await page.getByRole("cell", { name: "Organic search" }).first().waitFor();
  await page.getByRole("cell", { name: "Nigeria" }).first().waitFor();

  await page.goto(`${base}/realtime?project=${project.id}`);
  await page.getByTestId("active-now").getByText("2", { exact: true }).waitFor();

  // Sections from later phases must not show the demo's figures.
  await page.goto(`${base}/conversions?project=${project.id}`);
  await page.getByText("Arrives in Phase 4").waitFor();

  await page.goto(`${base}/behavior?project=${project.id}&range=today`);
  await page.getByRole("cell", { name: "signup-button" }).first().waitFor();
  // The heatmap's table view lists the exact positions.
  await page.getByRole("button", { name: "Show Click heatmap as a table" }).click();
  const heatmap = page.getByRole("region", { name: "Click heatmap data" });
  assert.deepEqual(await heatmap.locator("tbody tr").first().locator("th, td").allInnerTexts(), ["signup-button", "156", "120"]);

  assert.deepEqual(problems, []);
  console.log("Live dashboard test passed: sign in, figures for a known dataset, traffic, realtime, behavior.");
} finally {
  await browser?.close();
  server.kill();
}
