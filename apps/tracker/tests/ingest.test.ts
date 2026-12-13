import { describe, expect, it } from "vitest";
import { country, createHandler, parseUserAgent, redact, type Batch } from "../../../supabase/functions/paddie-ingest/handler.ts";

const NOW = Date.UTC(2026, 11, 13);
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function setup(result: "ok" | "forbidden" | "limited" = "ok") {
  const batches: Batch[] = [];
  const handle = createHandler(async (batch) => (batches.push(batch), result), () => NOW);
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    handle(new Request("https://api.test/ingest", {
      method: "POST",
      headers: { origin: "https://site.test", "user-agent": IPHONE, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }));
  return { batches, handle, post };
}
const pageview = { type: "pageview", at: NOW, path: "/pricing" };
const batch = (events: unknown[] = [pageview]) => ({ key: "pk_live_x", session: "12345678-abcd", events });

describe("ingest", () => {
  it("accepts a batch with 204 and records cleaned values", async () => {
    const { batches, post } = setup();
    const response = await post(
      batch([{ ...pageview, referrer: "https://www.google.com/search?q=secret", utm: { source: "news" } }]),
      { "cf-ipcountry": "NG", "x-forwarded-for": "203.0.113.9" },
    );
    expect(response.status).toBe(204);
    expect(batches[0]?.p_client).toMatchObject({ country: "Nigeria", device: "mobile", browser: "Safari", os: "iOS" });
    expect(batches[0]?.p_events[0]).toMatchObject({ referrer: "https://www.google.com/search", referrer_host: "google.com", utm_source: "news" });
    expect(JSON.stringify(batches[0])).not.toContain("203.0.113.9");
  });

  it("drops a referrer from the same site", async () => {
    const { batches, post } = setup();
    await post(batch([{ ...pageview, referrer: "https://site.test/home" }]));
    expect(batches[0]?.p_events[0]).toMatchObject({ referrer: null, referrer_host: null });
  });

  it("maps a refused key or origin to 403 and a rate limit to 429", async () => {
    expect((await setup("forbidden").post(batch())).status).toBe(403);
    expect((await setup("limited").post(batch())).status).toBe(429);
  });

  it("rejects requests it cannot trust or read", async () => {
    const { batches, post, handle } = setup();
    const bad = [
      "not json",
      batch([]),
      batch(Array(51).fill(pageview)),
      batch([{ ...pageview, type: "nonsense" }]),
      batch([{ ...pageview, at: NOW - 25 * 3_600_000 }]),
      batch([{ ...pageview, at: NOW + 25 * 3_600_000 }]),
      { ...batch(), session: "<script>" },
    ];
    for (const body of bad) expect((await post(body)).status).toBe(400);
    expect((await post("x".repeat(70_000))).status).toBe(413);
    expect((await handle(new Request("https://api.test/ingest", { method: "POST", body: "{}" }))).status).toBe(403);
    expect((await handle(new Request("https://api.test/ingest"))).status).toBe(405);
    expect(batches).toHaveLength(0);
  });

  it("drops crawlers without saying so", async () => {
    const { batches, post } = setup();
    expect((await post(batch(), { "user-agent": "Googlebot/2.1" })).status).toBe(204);
    expect(batches).toHaveLength(0);
  });

  it("redacts personal details", async () => {
    expect(redact("a.b+c@example.co.uk called +234 801 234 5678 with 4111 1111 1111 1111")).toBe("[email] called [phone] with [card]");
    expect(redact("order 20261213 has 3 items")).toBe("order 20261213 has 3 items");
    const { batches, post } = setup();
    await post(batch([{ type: "custom", at: NOW, name: "signup", props: { who: "me@example.com", plan: "pro", nested: { a: 1 } } }]));
    expect(batches[0]?.p_events[0]?.properties).toEqual({ who: "[email]", plan: "pro" });
  });

  it("reads the device and country", () => {
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36 Edg/120")).toEqual({ browser: "Edge", os: "Windows", device: "desktop" });
    expect(country(new Headers({ "cf-ipcountry": "XX" }))).toBeNull();
    expect(country(new Headers())).toBeNull();
  });

  it("falls back to the time zone for the country", async () => {
    const from = (zone: unknown) => country(new Headers(), zone);
    expect(from("Africa/Lagos")).toBe("Nigeria");
    expect(from("Europe/Berlin")).toBe("Germany");
    expect(from("Asia/Calcutta")).toBe("India");
    expect(from("UTC")).toBeNull();
    expect(from("Not/AZone")).toBeNull();
    expect(from(42)).toBeNull();
    const { batches, post } = setup();
    await post({ ...batch(), timezone: "Africa/Accra" });
    expect(batches[0]?.p_client.country).toBe("Ghana");
  });
});
