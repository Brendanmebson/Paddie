// The acceptance test on real data: sign in, check the dashboard's figures for a known set of visits,
// and save a goal, a funnel, an annotation and a segment the way a person would.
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

// Built before the visits are sent, so that a slow build does not age them out of the live figures.
const port = 3200;
const base = `http://localhost:${port}`;
const cwd = fileURLToPath(new URL("..", import.meta.url));
const settings = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.ANON_KEY, SUPABASE_SECRET_KEY: secret, NEXT_PUBLIC_PADDIE_DEMO: "0" };
execFileSync("pnpm", ["build"], { cwd, env: settings, stdio: "inherit" });

// The known dataset: three visitors, five page views. One of the three left after a single short page.
const run = Date.now();
const email = `dashboard-${run}@example.test`;
const password = `pw-${run}-${Math.random().toString(36).slice(2)}`;
const user = await call("/auth/v1/admin/users", { email, password, email_confirm: true });
const origin = "https://known.test";
const [project] = await call("/rest/v1/projects", { owner_id: user.id, name: "Known site", slug: `known-${run}`, primary_domain: "known.test", allowed_origins: [origin] });
const [key] = await call("/rest/v1/project_keys", { project_id: project.id });
const send = async (session, events, client = {}) =>
  assert.equal(
    await call("/rest/v1/rpc/ingest", { p_key: key.write_key, p_origin: origin, p_session: `${session}-${run}`, p_visitor: null, p_client: client, p_events: events }),
    "ok",
  );
const visit = (session, paths, referrer_host = null) =>
  send(
    session,
    paths.map((path) => ({ type: "pageview", at: new Date().toISOString(), path, referrer_host })),
    { country: "Nigeria", device: "desktop", browser: "Chrome", os: "macOS" },
  );
await visit("first", ["/", "/pricing"]);
await visit("second", ["/"], "google.com");
await visit("third", ["/", "/pricing"]);
// The first visitor also clicks a tagged button, scrolls halfway down and sends a form. The second's form is rejected.
const later = (type, name, properties) => ({ type, name, path: "/", at: new Date().toISOString(), properties });
await send("first", [later("click", "signup-button", { x: 156, y: 120, h: 4000 }), later("scroll", null, { depth: 50 }), later("form_submit", "contact", { ok: true })]);
await send("second", [later("form_submit", "contact", { ok: false })]);
// The same error for two visitors, and a paint time for all three: by nearest rank, p75 is 3000 ms.
const boom = later("error", "Uncaught Error: boom", { source: "/app.js", line: 3, column: 7, stack: "Error: boom at pay (https://known.test/app.js:3:7)" });
await send("first", [boom, later("vital", "LCP", { value: 1000, load: "a" })]);
await send("second", [later("vital", "LCP", { value: 2000, load: "b" })]);
await send("third", [boom, later("vital", "LCP", { value: 3000, load: "c" })]);

const server = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { cwd, env: settings, stdio: "inherit" });

let browser;
try {
  for (let i = 0; i < 100 && !(await fetch(`${base}/login`).catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 200));

  assert.equal((await fetch(`${base}/paddie.js`, { redirect: "manual" })).status, 200, "the tracker must load without signing in");
  const signedOut = await fetch(`${base}/overview`, { redirect: "manual" });
  assert.match(signedOut.headers.get("location") ?? "", /\/login$/, "the dashboard must require signing in");

  browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // A cold server on a busy machine can take a while to draw a page.
  page.setDefaultTimeout(60_000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));

  const signIn = async (address, secretWord) => {
    await page.getByLabel("Email").fill(address);
    await page.getByLabel("Password").fill(secretWord);
  };

  // Someone new creates an account and is in the dashboard at once, seeing nobody else's projects.
  const newcomer = `newcomer-${run}@example.test`;
  await page.goto(`${base}/login`);
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await signIn(newcomer, password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.waitForURL(/\/overview/);
  await page.getByRole("button", { name: "Add project" }).first().waitFor();
  assert.equal(await page.getByText("Known site").count(), 0, "a new account must not see other projects");

  // Signing up with an address that is taken says so.
  await page.context().clearCookies();
  await page.goto(`${base}/login`);
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await signIn(email, password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.getByText("That email already has an account").waitFor();
  problems.length = 0;

  // The owner of the known site signs in, after getting the password wrong once.
  await page.context().clearCookies();
  await page.goto(`${base}/login`);
  await signIn(email, "not-the-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Wrong email or password.").waitFor();
  // The wrong password is answered with a 400, which the browser logs.
  problems.length = 0;
  await signIn(email, password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/overview/);

  const figure = async (label, expected) => {
    const value = page.locator(`[data-metric="${label}"] dd .num`).first();
    await value.waitFor();
    assert.equal(await value.getAttribute("title"), expected, label);
  };
  await page.goto(`${base}/overview?project=${project.id}&range=today`);
  await figure("Visitors", "3");
  await figure("Sessions", "3");
  await figure("Pageviews", "5");
  await figure("Bounce rate", "33.33%");
  await page.getByRole("cell", { name: "/pricing" }).waitFor();

  await page.goto(`${base}/traffic?project=${project.id}&range=30d`);
  await figure("Sessions", "3");
  await page.getByRole("cell", { name: "google.com" }).first().waitFor();
  await page.getByRole("cell", { name: "Organic search" }).first().waitFor();
  await page.getByRole("cell", { name: "Nigeria" }).first().waitFor();

  await page.goto(`${base}/realtime?project=${project.id}`);
  await page.getByTestId("active-now").getByText("3", { exact: true }).waitFor();

  // Sections from later phases must not show the demo's figures.
  await page.goto(`${base}/settings?project=${project.id}`);
  await page.getByText("Arrives in a later phase").waitFor();

  // None of the three visitors can be recognised again, and the screen says so.
  await page.goto(`${base}/audience?project=${project.id}&range=today`);
  await figure("New visitors", "3");
  await page.getByText("Returning visitors are not recognised yet").waitFor();
  // The two visitors who saw a second page each have a timeline.
  await page.getByRole("button", { name: /2 pages/ }).nth(1).click();
  await page.getByRole("listitem").filter({ hasText: "/pricing" }).first().waitFor();

  await page.goto(`${base}/technology?project=${project.id}&range=today`);
  await page.getByRole("cell", { name: "Chrome" }).first().waitFor();
  await page.getByRole("cell", { name: "macOS" }).first().waitFor();

  /** The first cells of each row of a table, once `rows` of them are there. */
  const table = async (label, rows, cells) => {
    const body = page.getByRole("region", { name: `${label} table` }).locator("tbody tr");
    await body.nth(rows - 1).waitFor();
    return Promise.all((await body.all()).map(async (row) => (await row.locator("td").allInnerTexts()).slice(0, cells)));
  };
  await page.goto(`${base}/performance?project=${project.id}&range=today`);
  const slow = await table("Slowest pages", 1, 5);
  assert.deepEqual(slow.map(([path, samples, , , rating]) => [path, samples, rating]), [["/", "3", "Needs work"]]);

  await page.goto(`${base}/errors?project=${project.id}&range=today`);
  assert.deepEqual(await table("JavaScript errors", 1, 4), [["Uncaught Error: boom", "/app.js:3", "2", "2"]]);
  await figure("Affected sessions", "2");
  assert.deepEqual(await table("Failed forms", 1, 2), [["contact", "1"]]);
  await page.getByRole("button", { name: "Uncaught Error: boom" }).click();
  await page.getByLabel("Stack trace").waitFor();

  const conversions = `${base}/conversions?project=${project.id}&range=today`;
  const dialog = (name) => page.getByRole("dialog", { name });

  await page.goto(conversions);
  await page.getByText("No goals yet").waitFor();
  await page.getByRole("button", { name: "New goal" }).click();
  await dialog("New goal").getByLabel("Name", { exact: true }).fill("Saw pricing");
  await dialog("New goal").getByLabel("Path").fill("/pricing");
  await dialog("New goal").getByRole("button", { name: "Save goal" }).click();
  await page.getByRole("cell", { name: "Saw pricing", exact: true }).waitFor();

  await page.getByRole("button", { name: "New funnel" }).click();
  const funnel = dialog("New funnel");
  await funnel.getByLabel("Name", { exact: true }).fill("Signup");
  await funnel.getByRole("button", { name: "Add step" }).click();
  await funnel.getByLabel("Step 1 match").fill("/");
  await funnel.getByLabel("Step 2 match").fill("/pricing");
  await funnel.getByLabel("Step 3 type").selectOption("event");
  await funnel.getByLabel("Step 3 match").fill("signup-button");
  await funnel.getByRole("button", { name: "Save funnel" }).click();
  await funnel.waitFor({ state: "hidden" });

  // Loaded again, so what shows is what was stored.
  await page.goto(conversions);
  assert.deepEqual(await table("Goals", 1, 3), [["Saw pricing", "Path /pricing", "2"]]);
  const steps = await table("Funnel steps", 3, 5);
  assert.deepEqual(
    steps.map(([step, sessions, , dropped]) => [step, sessions, dropped]),
    [["1. /", "3", "0"], ["2. /pricing", "2", "1"], ["3. signup-button", "1", "1"]],
  );
  assert.deepEqual(await table("Forms", 1, 4), [["contact", "2", "1", "1"]]);

  await page.goto(`${base}/overview?project=${project.id}&range=today`);
  await figure("Conversion rate", "66.67%");

  await page.goto(`${base}/annotations?project=${project.id}`);
  await page.getByLabel("Note").fill("New pricing page");
  await page.getByRole("button", { name: "Add annotation" }).click();
  await page.getByRole("cell", { name: "New pricing page", exact: true }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Delete annotation New pricing page" }).click();
  await page.getByText("No annotations").waitFor();

  // A report: saved, given a schedule, and both still there after loading again.
  const reports = `${base}/reports?project=${project.id}&range=today`;
  await page.goto(reports);
  await page.getByLabel("Dimension").selectOption("country");
  await page.getByRole("cell", { name: "Nigeria" }).first().waitFor();
  await page.getByLabel("Report name").fill("By country");
  await page.getByRole("button", { name: "Save report" }).click();
  await page.getByRole("button", { name: "Schedule report By country" }).click();
  const schedule = dialog("Schedule By country");
  await schedule.getByLabel("Email address").fill("me@example.test");
  await schedule.getByRole("button", { name: "Save schedule" }).click();
  await schedule.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByRole("cell", { name: "Mondays at 08:00, by email" }).waitFor();

  await page.goto(`${base}/dashboards?project=${project.id}&range=today`);
  await page.getByRole("button", { name: "New dashboard" }).click();
  await dialog("New dashboard").getByLabel("Name", { exact: true }).fill("Daily");
  await dialog("New dashboard").getByRole("button", { name: "Create" }).click();
  await page.getByRole("button", { name: "Add widget" }).click();
  await page.getByRole("button", { name: "Remove Headline figure widget 1" }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Remove Headline figure widget 1" }).waitFor();

  const alerts = `${base}/alerts?project=${project.id}`;
  await page.goto(alerts);
  await page.getByLabel("Threshold").fill("1");
  await page.getByLabel("Over the last").selectOption("hour");
  await page.getByLabel("Email address").fill("me@example.test");
  await page.getByRole("button", { name: "Add alert" }).click();
  await page.getByRole("cell", { name: "Sessions below 1, over an hour" }).waitFor();
  // What the scheduler would write when one fires, as it shows to the person.
  await call("/rest/v1/notifications", {
    project_id: project.id, kind: "alert", channel: "email", target: "me@example.test", error: "Email is not set up yet.", attempts: 5,
    payload: { metric: "sessions", comparator: "below", threshold: 1, value: 0, period: "hour" },
  });
  await page.reload();
  await page.getByRole("cell", { name: "Email is not set up yet." }).waitFor();
  await page.getByText("Sessions was 0, below 1").first().waitFor();

  await page.goto(`${base}/overview?project=${project.id}&range=today&country=Nigeria`);
  await page.getByRole("button", { name: "Segments", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save current filters" }).click();
  await dialog("Save segment").getByLabel("Segment name").fill("From Nigeria");
  await dialog("Save segment").getByRole("button", { name: "Save" }).click();
  await dialog("Save segment").waitFor({ state: "hidden" });
  await page.reload();
  await page.getByRole("button", { name: "Segments", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete From Nigeria" }).click();
  await page.getByRole("button", { name: "Segments", exact: true }).click();
  await page.getByText("No saved segments.").waitFor();
  await page.keyboard.press("Escape");

  await page.goto(conversions);
  await page.getByRole("button", { name: "Delete goal Saw pricing" }).click();
  await page.getByText("No goals yet").waitFor();
  await page.getByRole("button", { name: "Delete funnel" }).click();
  await page.getByText("No funnels yet").waitFor();

  await page.goto(`${base}/behavior?project=${project.id}&range=today`);
  await page.getByRole("cell", { name: "signup-button" }).first().waitFor();
  // The heatmap's table view lists the exact positions.
  await page.getByRole("button", { name: "Show Click heatmap as a table" }).click();
  const heatmap = page.getByRole("region", { name: "Click heatmap data" });
  assert.deepEqual(await heatmap.locator("tbody tr").first().locator("th, td").allInnerTexts(), ["signup-button", "156", "120"]);

  // Monitoring: a site to check, a repository that deploys, and a service to read.
  const monitoring = `${base}/monitoring?project=${project.id}&range=today`;
  await page.goto(monitoring);
  await page.getByLabel("Address to check").fill("https://down.paddie.invalid/");
  await page.getByRole("button", { name: "Add monitor" }).click();
  await page.getByRole("cell", { name: "https://down.paddie.invalid/", exact: true }).waitFor();

  const addConnection = async (fill) => {
    await page.getByRole("button", { name: "Add connection" }).click();
    const form = dialog("Add connection");
    await fill(form);
    await form.getByRole("button", { name: "Save connection" }).click();
    await form.getByText("Saved.").waitFor();
    return form;
  };
  const github = await addConnection((form) => form.getByLabel("Name", { exact: true }).fill("Repository"));
  const hook = await github.getByLabel("Webhook URL").inputValue();
  assert.match(hook, /\/functions\/v1\/paddie-hooks\?c=[0-9a-f-]{36}$/);
  assert.match(await github.getByLabel("Secret (shown only now)").inputValue(), /^[0-9a-f]{48}$/);
  await github.getByRole("button", { name: "Done" }).click();

  // What the functions would record: a deploy, and two failed checks of the site.
  const [monitor] = await (await fetch(`${api}/rest/v1/monitors?select=id&project_id=eq.${project.id}`, { headers: { apikey: secret, authorization: `Bearer ${secret}`, "accept-profile": "paddie" } })).json();
  const record = async (name, body) => {
    const response = await fetch(`${api}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: secret, authorization: `Bearer ${secret}`, "content-type": "application/json", "content-profile": "paddie" },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, `${name}: ${response.status} ${await response.clone().text()}`);
  };
  await record("record_deployment", { p_connection: new URL(hook).searchParams.get("c"), p_deployment: { id: "1", status: "failed", environment: "Production", branch: "main", commit: "0123456789" } });
  for (let i = 0; i < 2; i++) await record("record_check", { p_monitor: monitor.id, p_up: false, p_error: "Could not connect." });

  await page.goto(monitoring);
  await page.getByRole("region", { name: "Uptime", exact: true }).getByText("Down", { exact: true }).waitFor();
  await page.getByRole("region", { name: "Incidents", exact: true }).getByText("Ongoing").waitFor();
  await page.getByRole("cell", { name: "main at 0123456", exact: true }).waitFor();
  await page.goto(`${base}/annotations?project=${project.id}`);
  await page.getByRole("cell", { name: "Deploy failed: main (0123456)", exact: true }).waitFor();

  await page.goto(monitoring);
  const service = await addConnection(async (form) => {
    await form.getByLabel("Provider").selectOption("supabase");
    await form.getByLabel("Name", { exact: true }).fill("Database");
    await form.getByLabel("Project ref").fill("abcdefghijklmnopqrst");
    await form.getByLabel("Access token").fill("not-a-real-token");
  });
  await service.getByRole("button", { name: "Done" }).click();
  await page.getByRole("region", { name: "Services", exact: true }).getByRole("listitem", { name: "Database" }).waitFor();

  for (const name of ["Delete connection Database", "Delete connection Repository", "Delete monitor https://down.paddie.invalid/"]) {
    await page.getByRole("button", { name }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  }
  await page.getByText("Nothing is monitored").waitFor();
  await page.getByText("No connections").waitFor();

  await page.goto(alerts);
  await page.getByLabel("Metric").selectOption("deployFailed");
  await page.getByLabel("Email address").fill("me@example.test");
  await page.getByRole("button", { name: "Add alert" }).click();
  await page.getByRole("cell", { name: "Failed deploy", exact: true }).waitFor();

  // Phase 9. Questions the dashboard asks before deleting are answered yes.
  page.on("dialog", (question) => void question.accept());

  // Ad spend from a Google Ads export, uploaded and still there after loading again.
  await page.goto(`${base}/traffic?project=${project.id}&range=today`);
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel("CSV from Google Ads or Meta").setInputFiles({ name: "ads.csv", mimeType: "text/csv", buffer: Buffer.from(`Day,Campaign,Cost,Clicks\n${today},Autumn,40,8\n`) });
  await page.getByRole("button", { name: "Import" }).click();
  await page.getByText("Imported.").waitFor();
  await page.reload();
  await page.getByRole("cell", { name: "Autumn", exact: true }).waitFor();

  // Recording is switched on, a recording arrives, and it plays.
  await page.goto(`${base}/replays?project=${project.id}`);
  await page.getByRole("switch", { name: "Recording is off" }).click();
  await page.getByRole("switch", { name: "Recording is on" }).waitFor();
  await page.getByLabel("Replay snippet").waitFor();
  const element = (tagName, id, childNodes) => ({ type: 2, tagName, attributes: {}, childNodes, id });
  const recorded = element("html", 2, [element("body", 3, [element("h1", 4, [{ type: 3, textContent: "Recorded page", id: 5 }])])]);
  const at = Date.now();
  await record("replay_ingest", {
    p_key: key.write_key,
    p_origin: origin,
    p_session: `first-${run}`,
    p_events: [
      { type: 4, data: { href: `${origin}/`, width: 800, height: 600 }, timestamp: at },
      { type: 2, data: { node: { type: 0, childNodes: [recorded], id: 1 }, initialOffset: { top: 0, left: 0 } }, timestamp: at + 1 },
      { type: 3, data: { source: 3, id: 1, x: 0, y: 0 }, timestamp: at + 3000 },
    ],
  });
  await page.reload();
  await page.getByRole("region", { name: "Recordings table" }).locator("tbody tr").first().getByRole("button").first().click();
  await page.frameLocator(".replay-stage iframe").getByText("Recorded page").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Delete recording" }).click();
  await page.getByText("No recordings").waitFor();

  // A public page, seen with no account, and gone when sharing stops.
  const team = `${base}/team?project=${project.id}`;
  await page.goto(team);
  await page.getByRole("button", { name: "Create public link" }).click();
  const shared = await page.getByLabel("Public link").inputValue();
  assert.match(shared, /\/share\/[0-9a-f]{64}$/);
  const open = await (await fetch(shared)).text();
  assert.ok(open.includes("Known site") && open.includes("/pricing"), "the public page shows the figures to anyone");
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await page.getByRole("button", { name: "Create public link" }).waitFor();
  assert.ok(!(await (await fetch(shared)).text()).includes("Known site"), "a link that was withdrawn shows nothing");

  // An invitation: the other account signs in from the link, joins, and can only look.
  await page.getByLabel("Email", { exact: true }).fill(newcomer);
  await page.getByRole("button", { name: "Create invitation" }).click();
  const invitation = await page.getByLabel(`Invitation link for ${newcomer}`).inputValue();
  await page.context().clearCookies();
  await page.goto(invitation);
  await page.getByRole("link", { name: "Sign in to accept" }).click();
  await signIn(newcomer, password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Join the project" }).click();
  await page.waitForURL(/\/overview/);
  await page.goto(team);
  await page.getByRole("cell", { name: newcomer }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Create invitation" }).count(), 0, "a viewer cannot invite");
  assert.equal(await page.getByRole("button", { name: "Create public link" }).count(), 0, "or make the project public");

  assert.deepEqual(problems, []);
  console.log("Live dashboard test passed: invitations, public page, ad spend, replay, monitoring,sign in, known figures, traffic, realtime, audience, technology, performance, errors, goals, funnel, forms, annotations, segments, behavior.");
} finally {
  await browser?.close();
  server.kill();
}
