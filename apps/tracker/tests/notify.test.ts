import { describe as group, expect, it } from "vitest";
import { unsafeAddress } from "../../../supabase/functions/_shared/net.ts";
import { createHandler, describe, type Deps, type Notification } from "../../../supabase/functions/paddie-notify/handler.ts";

const alert: Notification = {
  id: "n1",
  kind: "alert",
  channel: "webhook",
  target: "https://hooks.example.com/paddie",
  payload: { type: "alert", project: "Shop", metric: "bounceRate", comparator: "above", threshold: 0.5, value: 0.6667, period: "day" },
};

function run(notifications: Notification[], options: Partial<Deps> & { status?: number } = {}) {
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const finished: [string, string | null, boolean][] = [];
  const handler = createHandler({
    claim: async (secret) => (secret === "right" ? notifications : "denied"),
    finish: async (id, error, final) => void finished.push([id, error, final]),
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
      return new Response(null, { status: options.status ?? 200 });
    }) as typeof fetch,
    resolve: async () => ["93.184.216.34"],
    ...options,
  });
  const call = (secret = "right") => handler(new Request("https://fn.test", { method: "POST", headers: { "x-paddie-secret": secret } }));
  return { call, sent, finished };
}

group("notify", () => {
  it("says what crossed which line", () => {
    expect(describe(alert.payload)).toEqual({
      subject: "Shop: Bounce rate is above 50%",
      text: "Shop\nBounce rate in the last 24 hours was 66.7%, above your limit of 50%.",
    });
  });

  it("lists a report's rows", () => {
    const report = { type: "report", project: "Shop", report: "Countries", from: "2026-03-08", to: "2026-03-08", columns: ["sessions", "avgDuration"], rows: [{ key: "Ghana", values: [1, 75] }] };
    expect(describe(report).text).toBe("Shop, Countries, 2026-03-08\n\nGhana: Sessions 1, Average time 1m 15s");
  });

  it("says which deploy failed, and when a site goes and comes back", () => {
    expect(describe({ type: "deploy", project: "Shop", branch: "main", commit: "abc1234", environment: "Production" }).text).toBe(
      "Shop\nThe deploy of main at abc1234 (Production) failed.",
    );
    expect(describe({ type: "uptime", project: "Shop", url: "https://shop.test/", state: "recovered", minutes: 7 })).toEqual({
      subject: "Shop: site recovered",
      text: "Shop\nhttps://shop.test/ is back after 7 min.",
    });
  });

  it("delivers nothing without the secret", async () => {
    const t = run([alert]);
    expect((await t.call("wrong")).status).toBe(403);
    expect(t.sent).toEqual([]);
  });

  it("posts a webhook with the figures and a readable line", async () => {
    const t = run([alert]);
    expect(await (await t.call()).json()).toEqual({ delivered: 1, failed: 0 });
    expect(t.sent[0]!.url).toBe(alert.target);
    expect(t.sent[0]!.body).toMatchObject({ metric: "bounceRate", value: 0.6667, text: expect.stringContaining("66.7%") });
    expect(t.finished).toEqual([["n1", null, false]]);
  });

  it("tries a server error again, but not a refusal", async () => {
    for (const [status, final] of [[500, false], [429, false], [404, true], [302, true]] as const) {
      const t = run([alert], { status });
      await t.call();
      expect(t.finished).toEqual([["n1", `The receiver answered ${status}.`, final]]);
    }
  });

  it("refuses addresses that lead inside", async () => {
    const resolve = async () => ["10.0.0.5"];
    for (const target of ["http://hooks.example.com", "https://localhost/x", "https://127.0.0.1/x", "https://[::1]/x", "https://db.internal/x", "https://a:b@hooks.example.com"]) {
      expect(await unsafeAddress(target, async () => null), target).not.toBeNull();
    }
    expect(await unsafeAddress("https://sneaky.example.com", resolve)).toBe("That host points to a private address.");
    expect(await unsafeAddress("https://hooks.example.com", async () => ["93.184.216.34"])).toBeNull();
  });

  it("hands email over when it is set up, and says so when it is not", async () => {
    const email: Notification = { ...alert, channel: "email", target: "me@example.com" };
    const off = run([email]);
    await off.call();
    expect(off.finished).toEqual([["n1", "Email is not set up yet.", true]]);

    const on = run([email], { email: { url: "https://mail.example.com/api/system/send", secret: "s" } });
    await on.call();
    expect(on.sent[0]!.headers).toMatchObject({ "x-mailco-secret": "s", "idempotency-key": "paddie-n1" });
    expect(on.sent[0]!.body).toMatchObject({ to: "me@example.com", subject: "Shop: Bounce rate is above 50%" });
  });
});
