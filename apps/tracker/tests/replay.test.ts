import { describe, expect, it } from "vitest";
import { createHandler, type Chunk } from "../../../supabase/functions/paddie-replay/handler.ts";

const event = { type: 2, timestamp: 1, data: {} };
const body = { key: "pk_live_x", session: "session-1234", events: [event] };

async function post(payload: unknown, result: "ok" | "forbidden" | "limited" | "full" = "ok", agent = "Mozilla/5.0 Chrome/120") {
  const stored: Chunk[] = [];
  const handler = createHandler(async (chunk) => (stored.push(chunk), result));
  const response = await handler(
    new Request("https://fn.test/", { method: "POST", body: JSON.stringify(payload), headers: { origin: "https://shop.test", "user-agent": agent } }),
  );
  return { status: response.status, stored };
}

describe("replay ingest", () => {
  it("stores a chunk under its key, origin and session", async () => {
    expect(await post(body)).toEqual({
      status: 204,
      stored: [{ p_key: "pk_live_x", p_origin: "https://shop.test", p_session: "session-1234", p_events: [event] }],
    });
  });

  it("answers so the recorder knows whether to go on", async () => {
    expect((await post(body, "forbidden")).status).toBe(403);
    expect((await post(body, "limited")).status).toBe(429);
    expect((await post(body, "full")).status).toBe(413);
  });

  it("refuses what is not a recording", async () => {
    for (const bad of [{}, { ...body, events: [] }, { ...body, events: [{ type: "x" }] }, { ...body, session: "no" }, "text"]) {
      expect((await post(bad)).status).toBe(400);
    }
  });

  it("drops crawlers without saying so", async () => {
    expect(await post(body, "ok", "Googlebot")).toEqual({ status: 204, stored: [] });
  });

  it("takes the sting out of a forged page", async () => {
    const forged = {
      type: 2,
      timestamp: 1,
      data: { node: { attributes: { onclick: "steal()", "http-equiv": "refresh", href: " javascript:alert(1)", srcdoc: "<b>", class: "ok" } } },
    };
    const { stored } = await post({ ...body, events: [forged] });
    expect(stored[0]!.p_events).toEqual([{ type: 2, timestamp: 1, data: { node: { attributes: { href: "#", class: "ok" } } } }]);
  });
});
