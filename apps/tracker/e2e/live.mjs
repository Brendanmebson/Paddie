// The Phase 1 acceptance test: a real browser, the tracker, the edge function and the database.
// Needs a local Supabase (`supabase start`). It creates a throwaway user and project, so never aim it at a hosted one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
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
const key = env.SERVICE_ROLE_KEY;
const endpoint = `${api}/functions/v1/paddie-ingest`;

async function call(path, body) {
  const response = await fetch(`${api}${path}`, {
    method: body ? "POST" : "GET",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", "accept-profile": "paddie", "content-profile": "paddie", prefer: "return=representation" },
    body: body && JSON.stringify(body),
  });
  assert.ok(response.ok, `${path}: ${response.status} ${await response.clone().text()}`);
  return response.json();
}

const tracker = readFileSync(new URL("../../dashboard/public/paddie.js", import.meta.url));
let writeKey = "";
const server = createServer((request, response) => {
  if (request.url === "/paddie.js") return response.writeHead(200, { "content-type": "text/javascript" }).end(tracker);
  response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Test site</title><p>Hello</p>
<script defer src="/paddie.js" data-key="${writeKey}" data-api="${endpoint}"></script>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const run = Date.now();
const email = `live-${run}@example.test`;
const password = `pw-${run}-${Math.random().toString(36).slice(2)}`;
const user = await call("/auth/v1/admin/users", { email, password, email_confirm: true });
const [project] = await call("/rest/v1/projects", { owner_id: user.id, name: "Live test", slug: `live-${run}`, primary_domain: "127.0.0.1", allowed_origins: [origin] });
const [created] = await call("/rest/v1/project_keys", { project_id: project.id });
writeKey = created.write_key;

const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
try {
  const context = await browser.newContext({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120 Safari/537.36" });
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    let state = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => state });
    window.setVisibility = (value) => {
      state = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  const page = await context.newPage();
  const rows = (query) => call(`/rest/v1/${query}&project_id=eq.${project.id}`);
  const until = async (check, ms, what) => {
    const deadline = Date.now() + ms;
    while (!(await check())) {
      assert.ok(Date.now() < deadline, `timed out: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  // The first request can wait for the function to start, so warm it before timing anything.
  await fetch(endpoint, { method: "OPTIONS" });

  await page.goto(origin);
  await until(async () => (await rows("events?select=id&type=eq.pageview")).length === 1, 5000, "page view within 5 seconds");

  await page.waitForTimeout(3000);
  await page.evaluate(() => window.setVisibility("hidden"));
  await page.waitForTimeout(4000);
  await page.evaluate(() => window.setVisibility("visible"));
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.setVisibility("hidden"));
  const duration = async () => (await rows("sessions?select=duration_ms"))[0].duration_ms;
  await until(async () => (await duration()) >= 5000, 5000, "time on page recorded");
  const ms = await duration();
  assert.ok(ms < 7000, `the 4 hidden seconds were counted: ${ms} ms`);

  const refused = await fetch(endpoint, {
    method: "POST",
    headers: { origin: "https://evil.example", "user-agent": "Mozilla/5.0 Chrome/120" },
    body: JSON.stringify({ key: writeKey, session: "evil-session-1", events: [{ type: "pageview", at: Date.now(), path: "/" }] }),
  });
  assert.equal(refused.status, 403, "another origin must be rejected");
  assert.equal((await rows("sessions?select=id")).length, 1);

  // Phase 7, with nothing called by hand: the database's minute check raises the alert, and its
  // scheduler has the notify function deliver it. Email is not set up here, so the function says so.
  const inDatabase = (sql) => execFileSync("supabase", ["db", "query", "--local", sql], { stdio: ["ignore", "ignore", "inherit"] });
  // The database reaches the functions by the gateway's name inside the local network.
  inDatabase(`insert into paddie_private.settings values ('notify_url', 'http://kong:8000/functions/v1/paddie-notify')
    on conflict (key) do update set value = excluded.value`);
  await call("/rest/v1/alerts", { project_id: project.id, metric: "sessions", comparator: "above", threshold: 0, channel: "email", target: "me@example.test" });
  const outcome = async () => (await rows("notifications?select=error,attempts"))[0];
  try {
    await until(async () => (await outcome())?.error, 5 * 60_000, "alert raised and handled within 5 minutes");
  } catch (failure) {
    // Where the chain stopped: the job, its runs, the call to the function, or the delivery.
    for (const sql of [
      "select jobname, schedule, active from cron.job",
      "select status, return_message from cron.job_run_details order by start_time desc limit 3",
      "select status_code, error_msg, left(content, 200) from net._http_response order by created desc limit 3",
      "select kind, attempts, error from paddie.notifications",
    ]) execFileSync("supabase", ["db", "query", "--local", sql], { stdio: "inherit" });
    throw failure;
  }
  assert.equal((await outcome()).error, "Email is not set up yet.");

  // Phase 8. The owner connects GitHub, which stores the secret in the vault.
  const signedIn = await fetch(`${api}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: env.ANON_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const { access_token: token } = await signedIn.json();
  const secret = `hook-${run}`;
  const connected = await fetch(`${api}/rest/v1/rpc/connect`, {
    method: "POST",
    headers: { apikey: env.ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json", "content-profile": "paddie" },
    body: JSON.stringify({ p_project: project.id, p_provider: "github", p_name: "Repository", p_external: "", p_secret: secret }),
  });
  assert.ok(connected.ok, `connect: ${connected.status} ${await connected.clone().text()}`);
  const connection = await connected.json();
  for (const metric of ["deployFailed", "monitorDown"]) {
    await call("/rest/v1/alerts", { project_id: project.id, metric, comparator: "above", threshold: 0, channel: "email", target: "me@example.test" });
  }

  const deliver = (state, id, signature) => {
    const body = JSON.stringify({ deployment_status: { state, environment: "Production" }, deployment: { id, sha: "0123456789abcdef", ref: "main" } });
    return fetch(`${api}/functions/v1/paddie-hooks?c=${connection}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "deployment_status", "x-hub-signature-256": signature ?? `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` },
      body,
    });
  };
  assert.equal((await deliver("success", 1, "sha256=wrong")).status, 401, "an unsigned delivery must be rejected");
  assert.equal((await rows("deployments?select=id")).length, 0);
  assert.equal((await deliver("success", 1)).status, 204);
  assert.deepEqual(await rows("annotations?select=text,tag"), [{ text: "Deployed main (0123456)", tag: "deploy" }]);
  assert.equal((await deliver("failure", 2)).status, 204);
  assert.equal((await rows("notifications?select=id&kind=eq.deploy")).length, 1, "a failed build raises an alert");

  // A host that does not exist: down after two checks a minute apart, run by the same minute job.
  await call("/rest/v1/monitors", { project_id: project.id, url: "https://down.paddie.invalid/", interval_seconds: 60 });
  const uptimeAlert = async () => (await rows("notifications?select=payload&kind=eq.uptime"))[0];
  await until(uptimeAlert, 5 * 60_000, "site reported down within 5 minutes");
  assert.equal((await uptimeAlert()).payload.state, "down");
  assert.ok((await rows("uptime_checks?select=id")).length >= 2, "two failed checks come first");
  assert.equal((await rows("incidents?select=id&ended_at=is.null")).length, 1);

  // Phase 9. The replay function: nothing is taken until the owner switches recording on.
  const record = (from) =>
    fetch(`${api}/functions/v1/paddie-replay`, {
      method: "POST",
      headers: { origin: from, "content-type": "text/plain" },
      body: JSON.stringify({ key: writeKey, session: `replay-${run}`, events: [{ type: 4, timestamp: Date.now(), data: { href: `${from}/`, width: 800, height: 600 } }] }),
    });
  assert.equal((await record(origin)).status, 403, "recording is off until switched on");
  const switched = await fetch(`${api}/rest/v1/projects?id=eq.${project.id}`, {
    method: "PATCH",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", "content-profile": "paddie" },
    body: JSON.stringify({ replay: true }),
  });
  assert.ok(switched.ok, `switching recording on: ${switched.status}`);
  assert.equal((await record("https://evil.example")).status, 403, "another origin must be rejected");
  assert.equal((await record(origin)).status, 204);
  assert.equal((await rows("replays?select=id")).length, 1);

  console.log(`Live test passed: replay stored once switched on, page view stored,${ms} ms visible time, foreign origin rejected, alert raised and handled, signed deploy recorded, unsigned one rejected, failed build and dead site alerted.`);
} finally {
  await browser.close();
  server.close();
}
