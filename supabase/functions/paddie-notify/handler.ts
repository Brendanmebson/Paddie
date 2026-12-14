// Delivers the alerts and reports the database has queued. Kept free of Deno so it can be tested.
import { unsafeAddress, type Resolve } from "../_shared/net.ts";

export type Notification = {
  id: string;
  kind: "alert" | "report" | "deploy" | "uptime";
  channel: "email" | "webhook";
  target: string;
  payload: Record<string, unknown>;
};

export type Deps = {
  claim: (secret: string) => Promise<Notification[] | "denied">;
  finish: (id: string, error: string | null, final: boolean) => Promise<void>;
  fetch: typeof fetch;
  resolve: Resolve;
  /** Where email is handed over, when that is set up. */
  email?: { url: string; secret: string };
};

const METRIC_LABELS: Record<string, string> = {
  users: "Visitors", sessions: "Sessions", pageviews: "Pageviews", bounceRate: "Bounce rate", avgDuration: "Average time",
  pagesPerSession: "Pages per session", conversions: "Conversions", conversionRate: "Conversion rate", revenue: "Goal value",
  newUsers: "New visitors",
};

export function formatMetric(metric: string, value: unknown): string {
  if (typeof value !== "number") return "none";
  if (metric === "bounceRate" || metric === "conversionRate") return `${+(value * 100).toFixed(1)}%`;
  if (metric === "avgDuration") return value < 60 ? `${Math.round(value)}s` : `${Math.floor(value / 60)}m ${Math.round(value % 60)}s`;
  return String(+value.toFixed(2));
}

/** The message in words: the email body, and the `text` of a webhook, which chat tools show as it is. */
export function describe(payload: Record<string, unknown>): { subject: string; text: string } {
  const label = (m: unknown) => METRIC_LABELS[String(m)] ?? String(m);
  if (payload.type === "alert") {
    const metric = String(payload.metric);
    const window = payload.period === "hour" ? "hour" : "24 hours";
    const line = `${label(metric)} in the last ${window} was ${formatMetric(metric, payload.value)}, ${payload.comparator} your limit of ${formatMetric(metric, payload.threshold)}.`;
    return { subject: `${payload.project}: ${label(metric)} is ${payload.comparator} ${formatMetric(metric, payload.threshold)}`, text: `${payload.project}\n${line}` };
  }
  if (payload.type === "deploy") {
    const what = [payload.branch, payload.commit].filter(Boolean).join(" at ") || "a build";
    const where = payload.environment ? ` (${payload.environment})` : "";
    return { subject: `${payload.project}: deploy failed`, text: `${payload.project}\nThe deploy of ${what}${where} failed.${payload.url ? `\n${payload.url}` : ""}` };
  }
  if (payload.type === "uptime") {
    const down = payload.state === "down";
    const line = down ? `${payload.url} is down: ${payload.error ?? "no answer"}.` : `${payload.url} is back after ${payload.minutes} min.`;
    return { subject: `${payload.project}: site ${down ? "down" : "recovered"}`, text: `${payload.project}\n${line}` };
  }
  const columns = (payload.columns ?? []) as string[];
  const rows = (payload.rows ?? []) as { key: string; values: unknown[] }[];
  const range = payload.from === payload.to ? String(payload.from) : `${payload.from} to ${payload.to}`;
  const lines = rows.map((r) => `${r.key}: ${columns.map((c, i) => `${label(c)} ${formatMetric(c, r.values[i])}`).join(", ")}`);
  return { subject: `${payload.project}: ${payload.report} (${range})`, text: `${payload.project}, ${payload.report}, ${range}\n\n${lines.join("\n") || "No visits in this period."}` };
}

type Outcome = { error: string; final: boolean } | null;

async function post(deps: Deps, url: string, headers: Record<string, string>, body: unknown): Promise<Outcome> {
  try {
    // A redirect could lead anywhere, so it counts as a failure.
    const response = await deps.fetch(url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    if (response.ok) return null;
    const refused = response.status >= 300 && response.status < 500 && response.status !== 408 && response.status !== 429;
    return { error: `The receiver answered ${response.status}.`, final: refused };
  } catch {
    return { error: "The receiver could not be reached.", final: false };
  }
}

async function deliver(deps: Deps, n: Notification): Promise<Outcome> {
  const message = describe(n.payload);
  if (n.channel === "email") {
    if (!deps.email) return { error: "Email is not set up yet.", final: true };
    return post(deps, deps.email.url, { "x-mailco-secret": deps.email.secret, "idempotency-key": `paddie-${n.id}` }, { to: n.target, ...message });
  }
  const unsafe = await unsafeAddress(n.target, deps.resolve);
  if (unsafe) return { error: unsafe, final: true };
  return post(deps, n.target, {}, { ...n.payload, text: message.text });
}

export const createHandler = (deps: Deps) => async (request: Request): Promise<Response> => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const claimed = await deps.claim(request.headers.get("x-paddie-secret") ?? "");
  if (claimed === "denied") return new Response(null, { status: 403 });
  const results = await Promise.all(
    claimed.map(async (n) => {
      const outcome = await deliver(deps, n);
      await deps.finish(n.id, outcome?.error ?? null, outcome?.final ?? false);
      return outcome === null;
    }),
  );
  return Response.json({ delivered: results.filter(Boolean).length, failed: results.filter((ok) => !ok).length });
};
