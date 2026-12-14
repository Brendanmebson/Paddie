"use client";

import { Copy, Database, HeartPulse, Plug, Rocket, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { Connection, Deployment, Monitor, Provider } from "@/data/types";
import { formatDateTime } from "@/lib/dates";
import { formatDuration, formatPercent, formatValue } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { LIVE, SUPABASE_URL } from "@/lib/supabase/env";
import { newId, useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { Button } from "../ui/button";
import { Field, Input, Select, Switch } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";
import { Badge, EmptyState, Panel } from "../ui/panel";
import { trendChart } from "./charts";
import { useQueryData } from "./shared";

const PROVIDERS: Record<Provider, string> = { github: "GitHub", vercel: "Vercel", netlify: "Netlify", supabase: "Supabase" };
const DEPLOY_TONE = { building: "warning", succeeded: "positive", failed: "negative", cancelled: "neutral" } as const;
const INTERVALS = [[60, "Every minute"], [300, "Every 5 minutes"], [900, "Every 15 minutes"], [3600, "Every hour"]] as const;

const hookUrl = (id: string) => `${SUPABASE_URL}/functions/v1/paddie-hooks?c=${id}`;
const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
const formatBytes = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "That did not work.");

type Doomed = { title: string; text: string; run: () => Promise<void> };

export function Monitoring() {
  const { projectId } = useDashboard();
  if (!LIVE) {
    return (
      <Panel title="Monitoring">
        <EmptyState icon={HeartPulse} title="Works with your own data">
          Uptime checks, deploys and connected services are read for real sites, so the demo has none.
        </EmptyState>
      </Panel>
    );
  }
  if (!projectId || projectId === "all") {
    return (
      <Panel title="Monitoring">
        <EmptyState icon={HeartPulse} title="Choose a project">
          Monitors and connections belong to one project.
        </EmptyState>
      </Panel>
    );
  }
  return <ProjectMonitoring key={projectId} projectId={projectId} />;
}

function ProjectMonitoring({ projectId }: { projectId: string }) {
  const { invalidate } = useDashboard();
  const [doomed, setDoomed] = useState<Doomed | null>(null);
  const [error, setError] = useState<string>();

  // Checks and deploys arrive on their own.
  useEffect(() => {
    const timer = setInterval(invalidate, 30_000);
    return () => clearInterval(timer);
  }, [invalidate]);

  return (
    <>
      <Uptime projectId={projectId} onDelete={setDoomed} />
      <Deployments projectId={projectId} />
      <Services projectId={projectId} />
      <Connections projectId={projectId} onDelete={setDoomed} />
      <Modal open={doomed !== null} onOpenChange={(open) => !open && (setDoomed(null), setError(undefined))} title={doomed?.title ?? "Delete"} description={doomed?.text}>
        <div className="flex items-center justify-end gap-2 p-4">
          {error && <p role="alert" className="mr-auto text-sm text-negative">{error}</p>}
          <Button onClick={() => setDoomed(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => void doomed!.run().then(() => (setDoomed(null), setError(undefined)), (e) => setError(messageOf(e)))}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </>
  );
}

function Uptime({ projectId, onDelete }: { projectId: string; onDelete: (doomed: Doomed) => void }) {
  const { query, timezone, version } = useDashboard();
  const monitors = useCollection("monitors", projectId);
  const stats = useQueryData("uptime", () => dataSource.uptime(query));
  const incidents = useData(`incidents|${projectId}`, () => dataSource.incidents(projectId), version);
  const [chosen, setChosen] = useState<string>();
  const statsOf = (id: string) => stats?.monitors.find((m) => m.id === id);
  const shown = monitors.items?.find((m) => m.id === chosen) ?? monitors.items?.[0];
  const series = shown && statsOf(shown.id)?.series;
  const chart = useMemo(
    () => stats && series && trendChart({ starts: stats.starts, granularity: stats.granularity, timezone, name: "Response time", values: series, kind: "ms" }),
    [stats, series, timezone],
  );
  const urlOf = (id: string) => monitors.items?.find((m) => m.id === id)?.url ?? "";
  const status = (m: Monitor) => {
    if (!m.enabled) return ["neutral", "Paused"] as const;
    const s = statsOf(m.id);
    if (s?.down) return ["negative", "Down"] as const;
    if (s?.lastAt == null) return ["neutral", "Not checked yet"] as const;
    // One failed check is not an outage until the next one agrees.
    return s.lastUp ? (["positive", "Up"] as const) : (["warning", "Failing"] as const);
  };

  return (
    <>
      <Panel id="uptime" title="Uptime" subtitle="A site is down after two failed checks in a row. Uptime and response times cover the selected range.">
        <DataTable
          label="Monitors"
          searchable={false}
          rows={monitors.items}
          rowKey={(m) => m.id}
          onSelect={(m) => setChosen(m.id)}
          empty={
            <EmptyState icon={HeartPulse} title="Nothing is monitored">
              Add a website or API below to be checked for uptime and response time.
            </EmptyState>
          }
          columns={[
            { header: "Address", value: (m) => m.url },
            { header: "Status", value: (m) => status(m)[1], cell: (m) => <Badge tone={status(m)[0]}>{status(m)[1]}</Badge> },
            { header: "Uptime", numeric: true, value: (m) => { const s = statsOf(m.id); return s?.checks ? s.upChecks / s.checks : Number.NaN; }, cell: (m) => { const s = statsOf(m.id); return formatPercent(s?.checks ? s.upChecks / s.checks : Number.NaN); } },
            { header: "Average", numeric: true, value: (m) => statsOf(m.id)?.averageMs ?? Number.NaN, cell: (m) => formatValue(statsOf(m.id)?.averageMs ?? Number.NaN, "ms") },
            { header: "p95", numeric: true, value: (m) => statsOf(m.id)?.p95Ms ?? Number.NaN, cell: (m) => formatValue(statsOf(m.id)?.p95Ms ?? Number.NaN, "ms") },
            { header: "Last result", value: (m) => { const s = statsOf(m.id); return s?.lastAt ? (s.lastError ?? `${s.lastStatus} at ${formatDateTime(s.lastAt, timezone)}`) : ""; } },
            { header: "Checking", value: (m) => (m.enabled ? "On" : "Off"), cell: (m) => <Switch label={m.enabled ? "On" : "Off"} checked={m.enabled} onChange={(enabled) => void monitors.save({ ...m, enabled })} /> },
            {
              header: "Delete",
              numeric: true,
              actions: true,
              value: () => "",
              cell: (m) => (
                <Button variant="ghost" size="icon" className="size-6" aria-label={`Delete monitor ${m.url}`} onClick={() => onDelete({ title: "Delete monitor", text: `This also deletes the check history of ${m.url}.`, run: () => monitors.remove(m.id) })}>
                  <Icon icon={Trash2} />
                </Button>
              ),
            },
          ]}
        />
        <NewMonitor projectId={projectId} save={monitors.save} />
      </Panel>
      {shown && (
        <ChartPanel
          title="Response time"
          subtitle={shown.url}
          data={chart}
          height={200}
          actions={
            (monitors.items?.length ?? 0) > 1 && (
              <Select aria-label="Monitor shown" value={shown.id} onChange={(e) => setChosen(e.target.value)}>
                {monitors.items!.map((m) => <option key={m.id} value={m.id}>{m.url}</option>)}
              </Select>
            )
          }
        />
      )}
      {Boolean(incidents?.length) && (
        <Panel title="Incidents">
          <DataTable
            label="Incidents"
            searchable={false}
            rows={incidents}
            rowKey={(i) => i.id}
            columns={[
              { header: "Address", value: (i) => urlOf(i.monitorId) },
              { header: "Began", value: (i) => i.startedAt, cell: (i) => formatDateTime(i.startedAt, timezone) },
              { header: "Lasted", value: (i) => (i.endedAt ?? Number.MAX_SAFE_INTEGER) - i.startedAt, cell: (i) => (i.endedAt ? formatDuration((i.endedAt - i.startedAt) / 1000) : <Badge tone="negative">Ongoing</Badge>) },
              { header: "Reason", value: (i) => i.error ?? "" },
            ]}
          />
        </Panel>
      )}
    </>
  );
}

function NewMonitor({ projectId, save }: { projectId: string; save: (monitor: Monitor) => Promise<void> }) {
  const [draft, setDraft] = useState({ url: "", method: "GET" as Monitor["method"], status: "200", interval: 300 });
  const [error, setError] = useState<{ url?: string; status?: string }>({});
  return (
    <form
      noValidate
      aria-label="Add monitor"
      className="mt-3 grid items-start gap-3 border-t border-border pt-3 sm:grid-cols-2 xl:grid-cols-[3fr_1fr_1fr_1.5fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        const next: typeof error = {};
        const expected = Number(draft.status);
        if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(draft.url.trim())) next.url = "Enter an address starting with http:// or https://.";
        if (!Number.isInteger(expected) || expected < 100 || expected > 599) next.status = "100 to 599.";
        setError(next);
        if (Object.keys(next).length) return;
        save({ id: newId(), projectId, url: draft.url.trim(), method: draft.method, expectedStatus: expected, intervalSeconds: draft.interval, timeoutMs: 10_000, enabled: true }).then(
          () => setDraft({ ...draft, url: "" }),
          (failure) => setError({ url: messageOf(failure) }),
        );
      }}
    >
      <Field label="Address to check" error={error.url}>
        {(p) => <Input {...p} inputMode="url" placeholder="https://example.com" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />}
      </Field>
      <Field label="Method">
        {(p) => (
          <Select {...p} value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value as Monitor["method"] })}>
            <option>GET</option>
            <option>HEAD</option>
          </Select>
        )}
      </Field>
      <Field label="Expected status" error={error.status}>
        {(p) => <Input {...p} type="number" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} />}
      </Field>
      <Field label="How often">
        {(p) => (
          <Select {...p} value={draft.interval} onChange={(e) => setDraft({ ...draft, interval: Number(e.target.value) })}>
            {INTERVALS.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}
          </Select>
        )}
      </Field>
      <Button type="submit" variant="primary" className="self-end xl:mt-5 xl:self-start">Add monitor</Button>
    </form>
  );
}

function Deployments({ projectId }: { projectId: string }) {
  const { timezone, version } = useDashboard();
  const deployments = useData(`deployments|${projectId}`, () => dataSource.deployments(projectId), version);
  const what = (d: Deployment) => [d.branch, d.commit?.slice(0, 7)].filter(Boolean).join(" at ") || "-";
  return (
    <Panel id="deployments" title="Deployments" subtitle="Reported by your host's webhook. Finished production deploys are marked on the charts.">
      <DataTable
        label="Deployments"
        rows={deployments}
        rowKey={(d) => d.id}
        empty={
          <EmptyState icon={Rocket} title="No deploys yet">
            Connect GitHub, Vercel or Netlify below. Deploys appear as they happen.
          </EmptyState>
        }
        columns={[
          { header: "Status", value: (d) => d.status, cell: (d) => <Badge tone={DEPLOY_TONE[d.status]}>{d.status}</Badge> },
          { header: "Branch and commit", value: what, cell: (d) => <span className="font-mono text-xs">{what(d)}</span> },
          { header: "Environment", value: (d) => d.environment ?? "" },
          { header: "When", value: (d) => d.at, cell: (d) => formatDateTime(d.at, timezone) },
          {
            header: "Link",
            actions: true,
            value: (d) => d.url ?? "",
            // Only web addresses become links: the value comes from a webhook.
            cell: (d) => d.url?.startsWith("http") && <a className="text-accent underline" href={d.url} target="_blank" rel="noreferrer noopener">Open</a>,
          },
        ]}
      />
    </Panel>
  );
}

function Services({ projectId }: { projectId: string }) {
  const { timezone, version } = useDashboard();
  const connections = useCollection("connections", projectId);
  const readings = useData(`readings|${projectId}`, () => dataSource.serviceReadings(projectId), version);
  const services = connections.items?.filter((c) => c.provider === "supabase") ?? [];
  return (
    <Panel id="services" title="Services" subtitle="Read every 15 minutes">
      {services.length === 0 ? (
        <EmptyState icon={Database} title="No services connected">
          Connect a Supabase project below to see its database size and health.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {services.map((c) => {
            const own = readings?.filter((r) => r.connectionId === c.id) ?? [];
            const value = (metric: string) => own.find((r) => r.metric === metric)?.value;
            const size = value("database_size");
            const open = value("connections");
            return (
              <li key={c.id} aria-label={c.name} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                <span className="font-semibold">{c.name}</span>
                <span className="text-sm">Database size <strong className="num">{size === undefined ? "-" : formatBytes(size)}</strong></span>
                <span className="text-sm">Open connections <strong className="num">{open ?? "-"}</strong></span>
                <span className="flex flex-wrap gap-1">
                  {own.filter((r) => r.unit === "health").map((r) => (
                    <Badge key={r.metric} tone={r.value ? "positive" : "negative"}>
                      {r.metric.replace("health:", "")} {r.value ? "healthy" : "unhealthy"}
                    </Badge>
                  ))}
                </span>
                <span className="ml-auto text-xs text-text-3">
                  {c.lastSyncedAt ? `Last read ${formatDateTime(c.lastSyncedAt, timezone)}` : "Waiting for the first reading"}
                </span>
                {c.error && <p className="w-full text-sm text-negative">{c.error}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Field label={label}>
      {(p) => (
        <div className="flex gap-2">
          <Input {...p} readOnly value={value} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
          <Button onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}>
            <Icon icon={Copy} />
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
    </Field>
  );
}

function Steps({ provider }: { provider: Provider }) {
  if (provider === "github") {
    return <p>In the repository, open Settings, then Webhooks, then Add webhook. Paste the URL and secret, set the content type to application/json, and select the events Deployment statuses and Workflow runs.</p>;
  }
  if (provider === "netlify") {
    return <p>In the project, open Notifications and add an outgoing webhook for each of Deploy started, Deploy succeeded and Deploy failed. Paste the URL, and the secret as the JWS secret token.</p>;
  }
  if (provider === "vercel") {
    return <p>In your team settings, open Webhooks. Select the deployment events (created, succeeded, error, canceled) and the project, paste the URL, then copy the secret Vercel shows into the box below. Vercel offers account webhooks on Pro and Enterprise; on Hobby, connect GitHub instead.</p>;
  }
  return <p>Create an access token in your Supabase account. A scoped token with only the Database read and Project Settings read permissions is best. A classic token has full access to your whole account. Database read also allows reading your data; PADDIE only asks for the size and the number of connections.</p>;
}

function Connections({ projectId, onDelete }: { projectId: string; onDelete: (doomed: Doomed) => void }) {
  const { timezone } = useDashboard();
  const connections = useCollection("connections", projectId);
  const [adding, setAdding] = useState(false);
  const state = (c: Connection) => {
    if (c.status === "error") return ["negative", "Problem"] as const;
    return c.status === "ok" ? (["positive", "Connected"] as const) : (["warning", "Waiting"] as const);
  };
  return (
    <Panel id="connections" title="Connections" subtitle="Tokens and secrets are stored encrypted and cannot be read back" actions={<Button size="sm" onClick={() => setAdding(true)}>Add connection</Button>}>
      <DataTable
        label="Connections"
        searchable={false}
        rows={connections.items}
        rowKey={(c) => c.id}
        empty={
          <EmptyState icon={Plug} title="No connections">
            Add one to record deploys or read a service.
          </EmptyState>
        }
        columns={[
          { header: "Name", value: (c) => c.name },
          { header: "Provider", value: (c) => PROVIDERS[c.provider] },
          { header: "Status", value: (c) => state(c)[1], cell: (c) => <Badge tone={state(c)[0]}>{state(c)[1]}</Badge> },
          { header: "Last heard from", value: (c) => c.lastSyncedAt ?? 0, cell: (c) => (c.lastSyncedAt ? formatDateTime(c.lastSyncedAt, timezone) : "Never") },
          {
            header: "Webhook URL",
            actions: true,
            value: () => "",
            cell: (c) => c.provider !== "supabase" && (
              <Button variant="ghost" size="sm" aria-label={`Copy webhook URL of ${c.name}`} onClick={() => void navigator.clipboard.writeText(hookUrl(c.id))}>
                <Icon icon={Copy} />
                Copy
              </Button>
            ),
          },
          {
            header: "Delete",
            numeric: true,
            actions: true,
            value: () => "",
            cell: (c) => (
              <Button variant="ghost" size="icon" className="size-6" aria-label={`Delete connection ${c.name}`} onClick={() => onDelete({ title: "Delete connection", text: `This deletes the stored ${c.provider === "supabase" ? "token" : "secret"} and the history recorded through ${c.name}.`, run: () => connections.remove(c.id) })}>
                <Icon icon={Trash2} />
              </Button>
            ),
          },
        ]}
      />
      <Modal open={adding} onOpenChange={setAdding} title="Add connection">
        {adding && <NewConnectionForm projectId={projectId} onClose={() => setAdding(false)} />}
      </Modal>
    </Panel>
  );
}

function NewConnectionForm({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { invalidate } = useDashboard();
  const [id] = useState(newId);
  const [generated] = useState(newSecret);
  const [draft, setDraft] = useState({ provider: "github" as Provider, name: "", ref: "", pasted: "" });
  const [error, setError] = useState<{ name?: string; ref?: string; pasted?: string; save?: string }>({});
  const [done, setDone] = useState(false);
  const { provider } = draft;
  const paste = provider === "vercel" || provider === "supabase";

  if (done) {
    return (
      <div className="flex flex-col gap-3 overflow-y-auto p-4 text-sm">
        <p role="status">Saved.</p>
        {provider !== "supabase" && <Copyable label="Webhook URL" value={hookUrl(id)} />}
        {(provider === "github" || provider === "netlify") && (
          <>
            <Copyable label="Secret (shown only now)" value={generated} />
            <Steps provider={provider} />
          </>
        )}
        {provider === "supabase" && <p>The first reading arrives within a few minutes.</p>}
        <Button variant="primary" className="self-end" onClick={onClose}>Done</Button>
      </div>
    );
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-3 overflow-y-auto p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const next: typeof error = {};
        if (!draft.name.trim()) next.name = "Enter a name.";
        if (provider === "supabase" && !/^[a-z]{20}$/.test(draft.ref.trim())) next.ref = "The ref is 20 letters, from the project's address.";
        if (paste && draft.pasted.trim().length < 8) next.pasted = `Paste the ${provider === "vercel" ? "secret" : "token"}.`;
        setError(next);
        if (Object.keys(next).length) return;
        dataSource
          .connect({ id, projectId, provider, name: draft.name.trim(), externalId: provider === "supabase" ? draft.ref.trim() : "", secret: paste ? draft.pasted.trim() : generated })
          .then(() => (invalidate(), setDone(true)), (failure) => setError({ save: messageOf(failure) }));
      }}
    >
      <Field label="Provider">
        {(p) => (
          <Select {...p} value={provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value as Provider, pasted: "" })}>
            {Object.entries(PROVIDERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Name" error={error.name}>
        {(p) => <Input {...p} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}
      </Field>
      {paste && <Steps provider={provider} />}
      {provider === "vercel" && <Copyable label="Webhook URL" value={hookUrl(id)} />}
      {provider === "supabase" && (
        <Field label="Project ref" error={error.ref}>
          {(p) => <Input {...p} value={draft.ref} onChange={(e) => setDraft({ ...draft, ref: e.target.value })} />}
        </Field>
      )}
      {paste && (
        <Field label={provider === "vercel" ? "Secret from Vercel" : "Access token"} error={error.pasted}>
          {(p) => <Input {...p} type="password" autoComplete="off" value={draft.pasted} onChange={(e) => setDraft({ ...draft, pasted: e.target.value })} />}
        </Field>
      )}
      {error.save && <p role="alert" className="text-negative">{error.save}</p>}
      <Button type="submit" variant="primary" className="self-end">Save connection</Button>
    </form>
  );
}
