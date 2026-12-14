// Loads the built tracker into a fake site and reads what it sends. The clock is controlled, so no test waits.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

type Sent = { session: string; events: { type: string; path: string; delta?: number; props?: Record<string, unknown>; utm?: object; name?: string }[] };

// Pinned, so the result does not depend on the machine's own zone (CI runs on UTC).
test.use({ timezoneId: "Africa/Lagos" });

const tracker = readFileSync(new URL("../../dashboard/public/paddie.js", import.meta.url), "utf8");
const HTML = `<!doctype html><title>Home</title>
<script src="/paddie.js" data-key="pk_live_test" data-api="http://api.test/ingest"></script>
<a id="out" href="http://other.test/page?token=abc">Out</a>
<a id="file" href="/guide.pdf">File</a>
<a id="ignored" data-track-ignore href="http://other.test/">Ignored</a>`;

async function open(page: Page, init?: () => void, path = "/", html = HTML) {
  const sent: Sent[] = [];
  await page.clock.install({ time: new Date("2026-12-13T10:00:00Z") });
  await page.addInitScript(() => {
    // The tracker ignores automated browsers, and this is one.
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    Object.defineProperty(Navigator.prototype, "userAgent", { get: () => "Mozilla/5.0 (Macintosh) Chrome/120 Safari/537.36" });
    let state = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => state });
    (window as never as { setVisibility: (v: string) => void }).setVisibility = (v) => {
      state = v;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    // Beacons are not always visible to request interception, so send them as fetches.
    navigator.sendBeacon = (url, body) => (void fetch(url, { method: "POST", body, keepalive: true }), true);
    // Links are not followed and forms are not sent. A form's buttons keep their normal behaviour.
    addEventListener("click", (e) => {
      if (!(e.target as Element).closest?.("form")) e.preventDefault();
    });
    addEventListener("submit", (e) => e.preventDefault());
  });
  if (init) await page.addInitScript(init);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.host === "api.test") {
      sent.push(JSON.parse(route.request().postData()!));
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    }
    if (url.pathname === "/paddie.js") return route.fulfill({ contentType: "text/javascript", body: tracker });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: APP });
    return route.fulfill({ contentType: "text/html", body: html });
  });
  await page.goto(`http://site.test${path}`);
  return sent;
}

const all = (sent: Sent[]) => sent.flatMap((b) => b.events);
// Clicks, scrolling and speed measurements have their own tests below.
const events = (sent: Sent[]) => all(sent).filter((e) => e.type !== "scroll" && e.type !== "click" && e.type !== "vital");
const visible = (page: Page, value: "visible" | "hidden") => page.evaluate((v) => (window as never as { setVisibility: (v: string) => void }).setVisibility(v), value);
const wait = async (page: Page, ms: number) => {
  await page.clock.runFor(ms);
  // Lets intercepted requests reach the test.
  await page.evaluate(() => 0);
};
const total = (sent: Sent[]) => events(sent).reduce((sum, e) => sum + (e.delta ?? 0), 0);

test("sends a page view with its campaign, within a second", async ({ page }) => {
  const sent = await open(page, undefined, "/pricing?utm_source=news&x=1");
  await wait(page, 1000);
  expect(events(sent)).toMatchObject([{ type: "pageview", path: "/pricing", utm: { source: "news" } }]);
  expect((sent[0] as unknown as { timezone: string }).timezone).toBe("Africa/Lagos");
});

test("counts only visible time when the tab is switched", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 20_000);
  await visible(page, "hidden");
  await wait(page, 120_000);
  await visible(page, "visible");
  await wait(page, 10_000);
  await visible(page, "hidden");
  await wait(page, 2000);
  expect(total(sent)).toBeGreaterThanOrEqual(30_000);
  expect(total(sent)).toBeLessThan(31_000);
});

test("stops counting 60 seconds after the last interaction", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 300_000);
  expect(total(sent)).toBeGreaterThan(59_000);
  expect(total(sent)).toBeLessThanOrEqual(60_000);
});

test("follows in-page navigation", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 5000);
  await page.evaluate(() => history.pushState({}, "", "/about"));
  await wait(page, 2000);
  await page.evaluate(() => history.replaceState({}, "", "/about?tab=2"));
  await wait(page, 2000);
  expect(events(sent).map((e) => `${e.type} ${e.path}`)).toEqual(["pageview /", "pageleave /", "pageview /about"]);
  expect(events(sent)[1]?.delta).toBeGreaterThanOrEqual(5000);
});

test("records outbound links and downloads, without queries", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 1000);
  for (const id of ["#out", "#file", "#ignored"]) await page.click(id);
  await wait(page, 2000);
  const clicks = events(sent).filter((e) => e.type === "outbound" || e.type === "download");
  expect(clicks.map((e) => [e.type, e.props?.url])).toEqual([
    ["outbound", "http://other.test/page"],
    ["download", "http://site.test/guide.pdf"],
  ]);
});

test("starts a new session after 30 idle minutes", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 1000);
  const first = sent[0]!.session;
  await visible(page, "hidden");
  await page.clock.fastForward("31:00");
  await visible(page, "visible");
  await wait(page, 2000);
  const last = sent.at(-1)!;
  expect(last.session).not.toBe(first);
  expect(all(sent.filter((b) => b.session === last.session)).some((e) => e.type === "pageview")).toBe(true);
});

test("sends nothing after opting out, until opting back in", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 1000);
  await page.evaluate(() => (window as never as { paddie: { optOut(): void } }).paddie.optOut());
  const before = sent.length;
  await page.reload();
  await wait(page, 30_000);
  expect(sent.length).toBe(before);
  await page.evaluate(() => (window as never as { paddie: { optIn(): void } }).paddie.optIn());
  await wait(page, 2000);
  expect(events(sent.slice(before))[0]?.type).toBe("pageview");
});

for (const [name, init] of [
  ["Do Not Track", () => Object.defineProperty(Navigator.prototype, "doNotTrack", { get: () => "1" })],
  ["Global Privacy Control", () => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true })],
  ["an automated browser", () => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => true, configurable: true })],
] as const) {
  test(`sends nothing for ${name}`, async ({ page }) => {
    // The setup above also defines webdriver, so it must stay redefinable.
    await page.addInitScript(() => {
      const define = Object.defineProperty;
      Object.defineProperty = (o, p, d) => define(o, p, { configurable: true, ...d });
    });
    const sent = await open(page, init);
    await wait(page, 30_000);
    expect(sent).toEqual([]);
  });
}

// A page with everything at a known place, so that positions can be checked exactly.
const KNOWN = `<!doctype html><title>Known</title>
<style>body{margin:0;height:4000px;width:100%}*{box-sizing:border-box}
#tagged,#plain,#space,#name,#mail,#skip,#card{position:absolute;left:100px;width:200px;height:40px;margin:0;padding:0;border:0}
#tagged{top:100px}#plain{top:200px}#space{top:300px}#name{top:400px}#mail{top:500px}#skip{top:600px}#card{top:700px}</style>
<button id="tagged" data-track="signup-button">Sign <b>up</b></button>
<button id="plain">  Buy
  now </button>
<p id="space">Private note for a visitor</p>
<input id="name" value="what the visitor typed">
<a id="mail" href="mailto:someone@example.test">Write to us</a>
<button id="skip" data-track-ignore>Ignored</button>
<div id="card" data-track="card"><textarea>typed text</textarea></div>
<script src="/paddie.js" data-key="pk_live_test" data-api="http://api.test/ingest"></script>`;

const clicks = (sent: Sent[]) => all(sent).filter((e) => e.type === "click") as (Sent["events"][number] & { name: string })[];

test("records clicks on tagged and untagged elements, never what was typed", async ({ page }) => {
  const sent = await open(page, undefined, "/", KNOWN);
  await wait(page, 1000);
  for (const id of ["#tagged", "#plain", "#space", "#name", "#mail", "#skip"]) await page.click(id);
  await page.click("#card textarea");
  await wait(page, 3000);
  expect(clicks(sent).map((e) => e.name)).toEqual(["signup-button", "Buy now", "p#space", "input#name", "Write to us", "card"]);
  expect(clicks(sent)[0]?.props).toMatchObject({ tag: "button", id: "tagged", track: "signup-button", text: "Sign up" });
  expect(clicks(sent)[5]?.props).toMatchObject({ tag: "textarea", track: "card" });
  const everything = JSON.stringify(sent);
  for (const secret of ["visitor typed", "typed text", "Private note", "someone@example.test"]) expect(everything).not.toContain(secret);
});

test("places clicks where they happened on the page", async ({ page }) => {
  const sent = await open(page, undefined, "/", KNOWN);
  await wait(page, 1000);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.click("#tagged", { position: { x: 100, y: 20 } });
  await page.click("#plain", { position: { x: 0, y: 0 } });
  await page.evaluate(() => scrollTo(0, 500));
  await page.click("#card", { position: { x: 190, y: 5 } });
  await wait(page, 3000);
  const at = clicks(sent).map((e) => [e.props?.x, e.props?.y, e.props?.h]);
  expect(at[0]).toEqual([Math.round((200 / width) * 1000), 120, 4000]);
  expect(at[1]).toEqual([Math.round((100 / width) * 1000), 200, 4000]);
  // Measured from the top of the page, not of the window.
  expect(at[2]?.[1]).toBe(705);
});

test("with auto clicks off, records only tagged elements", async ({ page }) => {
  const sent = await open(page, undefined, "/", KNOWN.replace("data-api", 'data-auto-clicks="false" data-api'));
  await wait(page, 1000);
  for (const id of ["#plain", "#tagged"]) await page.click(id);
  await wait(page, 3000);
  expect(clicks(sent).map((e) => e.name)).toEqual(["signup-button"]);
});

test("reports how far down each page was seen", async ({ page }) => {
  const sent = await open(page, undefined, "/", KNOWN);
  const depths = () => all(sent).filter((e) => e.type === "scroll").map((e) => e.props?.depth);
  const scrollTo = async (y: number) => {
    // Waits for the scroll event itself. The test clock's animation frames are not tied to the browser's.
    await page.evaluate((top) => new Promise((resolve) => {
      addEventListener("scroll", resolve, { once: true });
      window.scrollTo(0, top);
    }), y);
    await wait(page, 1500);
  };
  await page.setViewportSize({ width: 1000, height: 1000 });
  await wait(page, 2500);
  expect(depths()).toEqual([25]);
  await scrollTo(1000);
  await scrollTo(3000);
  await scrollTo(0);
  expect(depths()).toEqual([25, 50, 100]);
});

const FORMS = `<!doctype html><title>Forms</title>
<script src="/paddie.js" data-key="pk_live_test" data-api="http://api.test/ingest"></script>
<form name="contact">
  <input name="name" value="Ada Lovelace"><input name="id" value="42">
  <input id="email" type="email" required><input id="phone" required>
  <button id="send">Send</button>
</form>
<form id="newsletter" data-track-ignore><button id="quiet">Join</button></form>`;

const forms = (sent: Sent[]) => all(sent).filter((e) => e.type === "form_submit");

test("records a form submission by the form's name, and nothing typed into it", async ({ page }) => {
  const sent = await open(page, undefined, "/", FORMS);
  await wait(page, 1000);
  await page.fill("#email", "ada@example.test");
  await page.fill("#phone", "08012345678");
  await page.click("#send");
  await wait(page, 3000);
  expect(forms(sent).map((e) => [e.name, e.props])).toEqual([["contact", { ok: true }]]);
  expect(JSON.stringify(sent)).not.toMatch(/Ada|ada@|0801/);
});

test("records one failure when the browser rejects a form", async ({ page }) => {
  const sent = await open(page, undefined, "/", FORMS);
  await wait(page, 1000);
  await page.click("#send");
  await wait(page, 3000);
  expect(forms(sent).map((e) => [e.name, e.props])).toEqual([["contact", { ok: false }]]);
});

test("ignores a page checking its own fields, and ignored forms", async ({ page }) => {
  const sent = await open(page, undefined, "/", FORMS);
  await wait(page, 1000);
  await page.evaluate(() => document.querySelector("form")!.checkValidity());
  await page.click("#quiet");
  await wait(page, 3000);
  expect(forms(sent)).toEqual([]);
});

test("can have form tracking turned off", async ({ page }) => {
  const sent = await open(page, undefined, "/", FORMS.replace("data-api", 'data-track-forms="false" data-api'));
  await wait(page, 1000);
  await page.click("#send");
  await wait(page, 3000);
  expect(forms(sent)).toEqual([]);
});

const BROKEN = `<!doctype html><title>Broken</title>
<script src="/paddie.js" data-key="pk_live_test" data-api="http://api.test/ingest"></script>
<script src="/app.js?token=secret"></script>`;
// A file of its own, so that the browser says where the error happened.
const APP = `function fail() { throw new TypeError("Cart is empty"); }`;

const errors = (sent: Sent[]) => all(sent).filter((e) => e.type === "error");

test("reports a thrown error with where it happened, without the query", async ({ page }) => {
  const sent = await open(page, undefined, "/", BROKEN);
  await wait(page, 1000);
  // Not from a timer: the test clock runs those itself and would swallow the error.
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) {
      const script = document.createElement("script");
      script.textContent = "fail()";
      document.head.append(script);
    }
  });
  await wait(page, 3000);
  expect(errors(sent).map((e) => e.name)).toEqual(["Uncaught TypeError: Cart is empty", "Uncaught TypeError: Cart is empty"]);
  expect(errors(sent)[0]?.props).toMatchObject({ source: "/app.js", line: 1 });
  expect(JSON.stringify(sent)).not.toContain("secret");
});

test("reports an unhandled rejection, and nothing from a value that is not an error", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 1000);
  await page.evaluate(() => {
    void Promise.reject(new Error("Payment failed"));
    void Promise.reject({ email: "ada@example.test" });
  });
  await wait(page, 3000);
  expect(errors(sent).map((e) => e.name).sort()).toEqual(["Unhandled rejection", "Unhandled rejection: Error: Payment failed"]);
  expect(JSON.stringify(sent)).not.toContain("ada@");
});

test("stops after ten errors on a page", async ({ page }) => {
  const sent = await open(page);
  await wait(page, 1000);
  await page.evaluate(() => {
    for (let i = 0; i < 25; i++) void Promise.reject(new Error(`n${i}`));
  });
  await wait(page, 3000);
  expect(errors(sent)).toHaveLength(10);
});

const SLOW = `<!doctype html><title>Speed</title>
<script src="/paddie.js" data-key="pk_live_test" data-api="http://api.test/ingest"></script>
<h1>A heading large enough to be painted</h1><button id="work">Work</button><p id="below">Below</p>
<script>document.querySelector("#work").onclick = () => { const end = Date.now() + 120; while (Date.now() < end); };</script>`;

const vitals = (sent: Sent[]) => all(sent).filter((e) => e.type === "vital");

// These use the browser's own clock: a controlled one would also control what is being measured.
async function measured(page: Page, html = SLOW) {
  const sent: Sent[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    Object.defineProperty(Navigator.prototype, "userAgent", { get: () => "Mozilla/5.0 (Macintosh) Chrome/120 Safari/537.36" });
    navigator.sendBeacon = (url, body) => (void fetch(url, { method: "POST", body, keepalive: true }), true);
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.host === "api.test") {
      sent.push(JSON.parse(route.request().postData()!));
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    }
    if (url.pathname === "/paddie.js") return route.fulfill({ contentType: "text/javascript", body: tracker });
    return route.fulfill({ contentType: "text/html", body: html });
  });
  await page.goto("http://site.test/landing");
  return sent;
}
const hide = (page: Page) => page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));

test("sends the five Web Vitals of the landing page when it is left", async ({ page }) => {
  const sent = await measured(page);
  await page.waitForTimeout(500);
  // A shift the visitor did not cause, then a slow response to a click.
  await page.evaluate(() => document.querySelector("h1")!.style.setProperty("margin-top", "200px"));
  await page.waitForTimeout(700);
  await page.click("#work");
  await page.waitForTimeout(500);
  await page.evaluate(() => history.pushState({}, "", "/next"));
  await hide(page);
  await expect.poll(() => vitals(sent).length).toBe(5);
  const value = Object.fromEntries(vitals(sent).map((e) => [e.name, e.props?.value as number]));
  expect(Object.keys(value).sort()).toEqual(["CLS", "FCP", "INP", "LCP", "TTFB"]);
  expect(value.CLS).toBeGreaterThan(0);
  expect(value.INP).toBeGreaterThanOrEqual(100);
  expect(value.FCP).toBeGreaterThan(0);
  expect(value.LCP).toBeGreaterThan(0);
  expect(vitals(sent).every((e) => e.path === "/landing")).toBe(true);
  // Nothing has grown, so nothing is sent again.
  await hide(page);
  await page.waitForTimeout(1500);
  expect(vitals(sent)).toHaveLength(5);
});

test("can have errors and speed measurements turned off", async ({ page }) => {
  const sent = await measured(page, SLOW.replace("data-api", 'data-track-errors="false" data-track-vitals="false" data-api'));
  await page.waitForTimeout(300);
  await page.evaluate(() => void Promise.reject(new Error("unseen")));
  await page.waitForTimeout(300);
  await hide(page);
  await page.waitForTimeout(1500);
  expect(all(sent).filter((e) => e.type === "vital" || e.type === "error")).toEqual([]);
});
