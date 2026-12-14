// Checks monitored addresses and reads connected services, when the database says they are due.
// Kept free of Deno so it can be tested.
import { unsafeAddress, type Resolve } from "../_shared/net.ts";

export type Monitor = { id: string; url: string; method: "GET" | "HEAD"; expected_status: number; timeout_ms: number };
export type Service = { id: string; ref: string; token: string };
export type Check = { up: boolean; status: number | null; ms: number | null; error: string | null };
export type Reading = { metric: string; value: number; unit: "bytes" | "count" | "health" };

export type Deps = {
  claim: (secret: string) => Promise<{ monitors: Monitor[]; services: Service[] } | "denied">;
  recordCheck: (monitor: string, check: Check) => Promise<void>;
  recordMetrics: (connection: string, readings: Reading[], error: string | null) => Promise<void>;
  fetch: typeof fetch;
  resolve: Resolve;
  now: () => number;
};

const MAX_REDIRECTS = 5;

export async function check(deps: Deps, monitor: Monitor): Promise<Check> {
  const started = deps.now();
  const signal = AbortSignal.timeout(monitor.timeout_ms);
  let url = monitor.url;
  try {
    // Redirects are followed by hand, so that each address is checked before it is requested.
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const unsafe = await unsafeAddress(url, deps.resolve, ["http:", "https:"]);
      if (unsafe) return { up: false, status: null, ms: null, error: unsafe };
      const response = await deps.fetch(url, { method: monitor.method, redirect: "manual", signal, headers: { "user-agent": "PADDIE-monitor" } });
      // Only the answer matters, not the page.
      await response.body?.cancel().catch(() => {});
      const next = response.status >= 300 && response.status < 400 && response.headers.get("location");
      if (next && response.status !== monitor.expected_status) {
        url = new URL(next, url).href;
        continue;
      }
      const up = response.status === monitor.expected_status;
      return { up, status: response.status, ms: Math.round(deps.now() - started), error: up ? null : `Answered ${response.status}, expected ${monitor.expected_status}.` };
    }
    return { up: false, status: null, ms: null, error: "Redirected too many times." };
  } catch {
    const timedOut = signal.aborted;
    return { up: false, status: null, ms: null, error: timedOut ? `No answer within ${monitor.timeout_ms / 1000}s.` : "Could not connect." };
  }
}

const API = "https://api.supabase.com/v1/projects";
const SERVICES = ["db", "auth", "rest"];
const SIZE =
  "select pg_catalog.pg_database_size(pg_catalog.current_database()) as size, (select count(*) from pg_catalog.pg_stat_activity) as connections";

function refusal(status: number, permission: string) {
  if (status === 401) return "Supabase did not accept the token.";
  if (status === 403) return `The token lacks the ${permission} permission for this project.`;
  return `Supabase answered ${status}.`;
}

/** Database size, open connections and service health, as far as the token allows. */
export async function readSupabase(deps: Deps, service: Service): Promise<{ readings: Reading[]; error: string | null }> {
  if (!/^[a-z]{20}$/.test(service.ref)) return { readings: [], error: "That is not a Supabase project ref." };
  const request = (path: string, init: RequestInit = {}) =>
    deps.fetch(`${API}/${service.ref}${path}`, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${service.token}`, "content-type": "application/json" },
    });
  const readings: Reading[] = [];
  const problems: string[] = [];

  try {
    const response = await request("/database/query/read-only", { method: "POST", body: JSON.stringify({ query: SIZE }) });
    if (response.ok) {
      const body = await response.json();
      const row = (Array.isArray(body) ? body : (body?.result ?? []))[0];
      if (Number.isFinite(Number(row?.size))) {
        readings.push({ metric: "database_size", value: Number(row.size), unit: "bytes" });
        readings.push({ metric: "connections", value: Number(row.connections), unit: "count" });
      } else problems.push("Supabase answered without a database size.");
    } else problems.push(refusal(response.status, "Database (read)"));

    const health = await request(`/health?services=${SERVICES.join(",")}`);
    if (health.ok) {
      for (const s of (await health.json()) as { name: string; status: string }[]) {
        readings.push({ metric: `health:${s.name}`, value: s.status === "ACTIVE_HEALTHY" ? 1 : 0, unit: "health" });
      }
    } else problems.push(refusal(health.status, "Project Settings (read)"));
  } catch {
    problems.push("Supabase could not be reached.");
  }
  return { readings, error: problems.length ? [...new Set(problems)].join(" ") : null };
}

export const createHandler = (deps: Deps) => async (request: Request): Promise<Response> => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const due = await deps.claim(request.headers.get("x-paddie-secret") ?? "");
  if (due === "denied") return new Response(null, { status: 403 });
  await Promise.all([
    ...due.monitors.map(async (m) => deps.recordCheck(m.id, await check(deps, m))),
    ...due.services.map(async (s) => {
      const { readings, error } = await readSupabase(deps, s);
      await deps.recordMetrics(s.id, readings, error);
    }),
  ]);
  return Response.json({ checked: due.monitors.length, read: due.services.length });
};
