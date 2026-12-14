import { createHmac, createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createHandler as hooks, type Deployment, type Provider } from "../../../supabase/functions/paddie-hooks/handler.ts";
import { check, readSupabase, type Deps, type Monitor } from "../../../supabase/functions/paddie-monitor/handler.ts";

const secret = "hook-secret-123";
const id = "11111111-1111-1111-1111-111111111111";

const hmac = (algorithm: string, data: string, key = secret) => createHmac(algorithm, key).update(data);
const headersFor: Record<Provider, (body: string, key?: string) => Record<string, string>> = {
  github: (body, key) => ({ "x-hub-signature-256": `sha256=${hmac("sha256", body, key).digest("hex")}`, "x-github-event": "deployment_status" }),
  vercel: (body, key) => ({ "x-vercel-signature": hmac("sha1", body, key).digest("hex") }),
  netlify: (body, key) => {
    const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const head = `${part({ alg: "HS256" })}.${part({ iss: "netlify", sha256: createHash("sha256").update(body).digest("hex") })}`;
    return { "x-webhook-signature": `${head}.${hmac("sha256", head, key).digest("base64url")}` };
  },
};

async function deliver(provider: Provider, payload: unknown, headers?: Record<string, string>) {
  const recorded: (Deployment | null)[] = [];
  const body = JSON.stringify(payload);
  const handler = hooks({
    secretFor: async (c) => (c === id ? { provider, secret } : null),
    record: async (_, d) => void recorded.push(d),
  });
  const response = await handler(new Request(`https://fn.test/?c=${id}`, { method: "POST", body, headers: headers ?? headersFor[provider](body) }));
  return { status: response.status, recorded };
}

const github = {
  deployment_status: { state: "failure", environment: "Production" },
  deployment: { id: 9, sha: "abc123", ref: "main" },
};

describe("deploy webhooks", () => {
  it("refuses what is unsigned or signed with another secret, for every provider", async () => {
    for (const provider of ["github", "vercel", "netlify"] as const) {
      for (const headers of [{}, headersFor[provider](JSON.stringify(github), "another-secret")]) {
        expect(await deliver(provider, github, headers as Record<string, string>)).toEqual({ status: 401, recorded: [] });
      }
    }
  });

  it("refuses a Netlify signature made for a different body", async () => {
    expect((await deliver("netlify", { id: "d", state: "ready" }, headersFor.netlify("{}"))).status).toBe(401);
  });

  it("reads a GitHub deploy", async () => {
    expect(await deliver("github", github)).toEqual({
      status: 204,
      recorded: [{ id: "deployment-9", status: "failed", environment: "Production", commit: "abc123", branch: "main", url: undefined }],
    });
  });

  it("reads a Vercel deploy", async () => {
    const payload = { type: "deployment.succeeded", payload: { target: "production", deployment: { id: "dpl_1", url: "shop.vercel.app", meta: { githubCommitRef: "main" } } } };
    expect((await deliver("vercel", payload)).recorded[0]).toMatchObject({ id: "dpl_1", status: "succeeded", environment: "Production", branch: "main", url: "https://shop.vercel.app" });
  });

  it("reads a Netlify deploy", async () => {
    const payload = { id: "n1", state: "error", context: "deploy-preview", commit_ref: "abc", branch: "try" };
    expect((await deliver("netlify", payload)).recorded[0]).toMatchObject({ id: "n1", status: "failed", environment: "deploy-preview", commit: "abc" });
  });

  it("accepts a signed ping without recording a deploy", async () => {
    const body = JSON.stringify({ zen: "hello" });
    const headers = { ...headersFor.github(body), "x-github-event": "ping" };
    expect(await deliver("github", { zen: "hello" }, headers)).toEqual({ status: 204, recorded: [null] });
  });
});

const monitor: Monitor = { id: "m", url: "https://shop.example.com/", method: "GET", expected_status: 200, timeout_ms: 5000 };

function deps(answers: Record<string, () => Response>, asked: string[] = []): Deps {
  return {
    claim: async () => "denied",
    recordCheck: async () => {},
    recordMetrics: async () => {},
    fetch: (async (url: string) => {
      asked.push(url);
      const answer = Object.entries(answers).find(([prefix]) => url.startsWith(prefix));
      if (!answer) throw new TypeError("no such host");
      return answer[1]();
    }) as typeof fetch,
    resolve: async (host) => (host === "inside.example.com" ? ["192.168.1.4"] : ["93.184.216.34"]),
    now: () => 0,
  };
}

describe("uptime checks", () => {
  it("passes on the expected status and fails on any other", async () => {
    expect(await check(deps({ "https://shop.": () => new Response("ok") }), monitor)).toMatchObject({ up: true, status: 200 });
    expect(await check(deps({ "https://shop.": () => new Response(null, { status: 503 }) }), monitor)).toMatchObject({ up: false, status: 503, error: "Answered 503, expected 200." });
    expect(await check(deps({}), monitor)).toMatchObject({ up: false, error: "Could not connect." });
  });

  it("follows a redirect, but never into a private network", async () => {
    const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });
    expect(await check(deps({ "https://shop.example.com/new": () => new Response("ok"), "https://shop.": to("/new") }), monitor)).toMatchObject({ up: true });
    const asked: string[] = [];
    const inside = await check(deps({ "https://shop.": to("https://inside.example.com/admin") }, asked), monitor);
    expect(inside).toMatchObject({ up: false, error: "That host points to a private address." });
    expect(asked).toEqual([monitor.url]);
  });

  it("gives up on a redirect loop", async () => {
    const loop = () => new Response(null, { status: 301, headers: { location: "/again" } });
    expect(await check(deps({ "https://shop.": loop }), monitor)).toMatchObject({ error: "Redirected too many times." });
  });
});

describe("Supabase readings", () => {
  const service = { id: "s", ref: "abcdefghijklmnopqrst", token: "sbp_x" };
  const base = "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst";

  it("reads size, connections and health", async () => {
    const result = await readSupabase(
      deps({
        [`${base}/database`]: () => Response.json([{ size: "1048576", connections: 7 }], { status: 201 }),
        [`${base}/health`]: () => Response.json([{ name: "db", status: "ACTIVE_HEALTHY" }, { name: "auth", status: "UNHEALTHY" }]),
      }),
      service,
    );
    expect(result).toEqual({
      error: null,
      readings: [
        { metric: "database_size", value: 1048576, unit: "bytes" },
        { metric: "connections", value: 7, unit: "count" },
        { metric: "health:db", value: 1, unit: "health" },
        { metric: "health:auth", value: 0, unit: "health" },
      ],
    });
  });

  it("says which permission is missing, and keeps what it could read", async () => {
    const result = await readSupabase(
      deps({ [`${base}/database`]: () => Response.json([{ size: 5, connections: 1 }]), [`${base}/health`]: () => new Response(null, { status: 403 }) }),
      service,
    );
    expect(result.readings).toHaveLength(2);
    expect(result.error).toBe("The token lacks the Project Settings (read) permission for this project.");
  });

  it("never sends the token anywhere for a made-up ref", async () => {
    const asked: string[] = [];
    await readSupabase(deps({}, asked), { ...service, ref: "../../organizations" });
    expect(asked).toEqual([]);
  });
});
