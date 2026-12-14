import { VITAL_THRESHOLDS, VITALS } from "@paddie/shared";
import { bucketStarts, cohortWeeks, comparisonRange, DAY, granularityFor, type CompareMode, type Range } from "@/lib/dates";
import { supabase } from "@/lib/supabase/browser";
import type { BreakdownRow, ClickPoint, CountRow, DataSource, EventRow, FormRow, Journey, MonitorStats, Realtime, SlowPage } from "../source";
import type { AdResult, Collections, Deployment, DimensionId, Member, ReplayEvent, ServiceReading, Filters, Project, Query, WriteKey } from "../types";
import {
  fromRow,
  toErrorGroups,
  toVitals,
  type ErrorRows,
  type VitalRow,
  toAudience,
  toRetention,
  type AudienceRow,
  type RetentionRow,
  isSaved,
  ORDER,
  toDelivery,
  type NotificationRow,
  mergeCounts,
  mergeEvents,
  mergeForms,
  mergeRealtime,
  mergeRows,
  toGoalResults,
  toPage,
  toPathGraph,
  toProject,
  toRow,
  toTotals,
  withGoals,
  type GoalRow,
  type PathRow,
  type ProjectRow,
  type ReportRow,
  type Saved,
} from "./map";

/** Dimensions the tracker collects. Region, city and search queries are not. */
const COLLECTED = new Set<DimensionId>([
  "path", "entry", "exit", "channel", "referrer", "source", "medium", "campaign", "term", "content", "country", "device",
  "browser", "os", "screen", "language",
]);

const notYet = () => Promise.reject(new Error("This arrives in a later phase."));

function unwrap<T>({ data, error }: { data: unknown; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data as T;
}

/** The access rules skip rows without an error, so a change that touched nothing is one that was refused. */
function changed(result: { data: unknown; error: { message: string } | null }) {
  if (!unwrap<unknown[]>(result).length) throw new Error("This could not be changed.");
}

let cached: Project[] | null = null;

async function listProjects(): Promise<Project[]> {
  const rows = unwrap<ProjectRow[]>(await supabase().from("projects").select("*").order("created_at"));
  return (cached = rows.map(toProject));
}

/** The projects a query covers: one, or all of them for the combined view. */
async function covered(projectId: string): Promise<Project[]> {
  const find = (list: Project[]) => list.filter((p) => projectId === "all" || p.id === projectId);
  const known = cached ? find(cached) : [];
  return known.length ? known : find(await listProjects());
}

const zoneOf = (projects: Project[], projectId: string) => (projectId === "all" ? "UTC" : (projects[0]?.timezone ?? "UTC"));

// "plan" belongs to custom event properties, which are not filterable yet.
const applied = (filters: Filters) => Object.fromEntries(Object.entries(filters).filter(([name]) => name !== "plan"));

/** Calls one of the database functions for each project the query covers, and joins the rows. */
async function perProject<T>(projectId: string, range: Range, filters: Filters, name: string, extra: Record<string, unknown> = {}) {
  const lists = await Promise.all(
    (await covered(projectId)).map(async (p) =>
      unwrap<T[]>(
        await supabase().rpc(name, {
          p_project: p.id,
          p_from: new Date(range.from).toISOString(),
          p_to: new Date(range.to).toISOString(),
          p_filters: applied(filters),
          ...extra,
        }),
      ),
    ),
  );
  return lists.flat();
}

async function eventRows(q: Query, range: Range, starts: number[]) {
  if (!starts.length) return [];
  const lists = await Promise.all(
    (await covered(q.projectId)).map(async (p) =>
      unwrap<EventRow[]>(
        await supabase().rpc("event_rows", {
          p_project: p.id,
          p_starts: starts.map((s) => new Date(s).toISOString()),
          p_to: new Date(range.to).toISOString(),
          p_filters: applied(q.filters),
        }),
      ),
    ),
  );
  return mergeEvents(lists.flat());
}

type NamedRow = { name: string; path: string; count: number; sessions: number };
const counts = (rows: NamedRow[]): CountRow[] => mergeCounts(rows.map(({ path, ...r }) => ({ ...r, detail: path })));

async function report(projects: Project[], range: Range, starts: number[], dimension: string, series: boolean, filters: Filters) {
  if (!starts.length) return [];
  const lists = await Promise.all(
    projects.map(async (p) =>
      unwrap<ReportRow[]>(
        await supabase().rpc("report", {
          p_project: p.id,
          p_starts: starts.map((s) => new Date(s).toISOString()),
          p_to: new Date(range.to).toISOString(),
          p_dimension: dimension,
          p_series: series,
          p_filters: applied(filters),
        }),
      ),
    ),
  );
  return mergeRows(lists);
}

/** Null when the range ends before any of these projects existed, so there is nothing to compare with. */
function previousRange(projects: Project[], q: Query, compare: CompareMode, zone: string): Range | null {
  const range = comparisonRange(q, compare === "year" ? "year" : "previous", zone);
  // Events up to a day old are accepted, so data can start slightly before the project does.
  return projects.some((p) => range.to > p.createdAt - DAY) ? range : null;
}

/** Goal figures, kept apart by project. */
async function goalRows(projects: Project[], range: Range, starts: number[], filters: Filters) {
  if (!starts.length) return new Map<string, GoalRow[]>();
  return new Map(
    await Promise.all(
      projects.map(async (p) => {
        const result = await supabase().rpc("goal_rows", {
          p_project: p.id,
          p_starts: starts.map((s) => new Date(s).toISOString()),
          p_to: new Date(range.to).toISOString(),
          p_filters: applied(filters),
        });
        return [p.id, unwrap<GoalRow[]>(result)] as const;
      }),
    ),
  );
}

/** Where "good" ends and "poor" begins for each metric, for the database to count against. */
const LIMITS = Object.fromEntries(VITALS.map((name) => [name, [VITAL_THRESHOLDS[name].good, VITAL_THRESHOLDS[name].poor]]));

/** Calls a function that works over all the covered projects at once. */
async function together<T>(projects: Project[], name: string, args: Record<string, unknown>, filters: Filters) {
  const result = await supabase().rpc(name, { p_projects: projects.map((p) => p.id), p_filters: applied(filters), ...args });
  return unwrap<T>(result);
}

const iso = (ms: number) => new Date(ms).toISOString();

/** New visitors for the whole range and then each bucket, added up over the projects. */
async function newVisitors(projects: Project[], range: Range, starts: number[], filters: Filters) {
  if (!starts.length) return [];
  const lists = await Promise.all(
    projects.map(async (p) =>
      unwrap<number[]>(
        await supabase().rpc("new_visitors", {
          p_project: p.id,
          p_starts: starts.map((s) => new Date(s).toISOString()),
          p_to: new Date(range.to).toISOString(),
          p_filters: applied(filters),
        }),
      ),
    ),
  );
  return Array.from({ length: starts.length + 1 }, (_, i) => lists.reduce((sum, list) => sum + (list[i] ?? 0), 0));
}

async function seriesOf(projects: Project[], q: Query, range: Range, starts: number[]) {
  const [rows, goals, fresh] = await Promise.all([
    report(projects, range, starts, "total", true, q.filters),
    goalRows(projects, range, starts, q.filters),
    newVisitors(projects, range, starts, q.filters),
  ]);
  const completed = [...goals.values()].flat();
  const at = (bucket: number) => ({
    ...withGoals(toTotals(rows.find((r) => r.bucket === bucket)), completed, bucket, q.projectId === "all"),
    newUsers: fresh[bucket] ?? 0,
  });
  return { totals: at(0), series: (count: number) => Array.from({ length: count }, (_, i) => at(i + 1)) };
}

async function saved<C extends keyof Saved>(collection: C, projectId: string): Promise<Saved[C][]> {
  const query = supabase().from(collection).select("*").order(ORDER[collection]);
  const rows = unwrap<Parameters<typeof fromRow>[1][]>(await (projectId === "all" ? query : query.eq("project_id", projectId)));
  return rows.map((row) => fromRow(collection, row));
}

export const supabaseSource: DataSource = {
  listProjects,

  createProject: async (input) => {
    const base = input.domain.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "project";
    const insert = (slug: string) =>
      supabase()
        .from("projects")
        .insert({
          name: input.name,
          slug,
          primary_domain: input.domain,
          allowed_origins: input.allowedOrigins,
          timezone: input.timezone,
          currency: input.currency,
        })
        .select()
        .single();
    let result = await insert(base);
    // The same domain can be added twice.
    if (result.error?.code === "23505") result = await insert(`${base}-${Date.now().toString(36)}`);
    if (result.error?.code === "42501") {
      throw new Error("This account is not allowed to create projects. Add it to paddie.creators (see the README).");
    }
    const project = toProject(unwrap<ProjectRow>(result));
    unwrap(await supabase().from("project_keys").insert({ project_id: project.id }));
    cached = null;
    return project;
  },

  updateProject: async (id, patch) => {
    const columns = {
      name: patch.name,
      primary_domain: patch.domain,
      allowed_origins: patch.allowedOrigins,
      timezone: patch.timezone,
      currency: patch.currency,
      retention_days: patch.retentionDays,
      replay: patch.replay,
    };
    unwrap(await supabase().from("projects").update(columns).eq("id", id));
    cached = null;
  },

  deleteProjectData: notYet,

  verifyInstallation: async (id) => {
    const rows = unwrap<unknown[]>(await supabase().from("events").select("id").eq("project_id", id).limit(1));
    return { received: rows.length > 0 };
  },

  liveVisitors: async () => {
    const rows = unwrap<{ project_id: string; visitors: number }[]>(await supabase().rpc("live"));
    return Object.fromEntries(rows.map((r) => [r.project_id, r.visitors]));
  },

  summary: async (q, compare) => {
    const projects = await covered(q.projectId);
    const zone = zoneOf(projects, q.projectId);
    const granularity = granularityFor(q);
    const starts = bucketStarts(q, granularity, zone);
    const prev = previousRange(projects, q, compare, zone);
    const [current, before] = await Promise.all([
      seriesOf(projects, q, q, starts),
      prev ? seriesOf(projects, q, prev, bucketStarts(prev, granularity, zone)) : null,
    ]);
    return {
      granularity,
      starts,
      totals: current.totals,
      series: current.series(starts.length),
      previousTotals: before?.totals ?? null,
      previousSeries: before?.series(starts.length) ?? null,
    };
  },

  breakdown: async (q, dimension, compare) => {
    const projects = await covered(q.projectId);
    const zone = zoneOf(projects, q.projectId);
    if (dimension === "date") {
      const starts = bucketStarts(q, granularityFor(q), zone);
      const current = await seriesOf(projects, q, q, starts);
      return current.series(starts.length).map((totals, i): BreakdownRow => ({ key: String(starts[i]), totals, previous: null }));
    }
    if (!COLLECTED.has(dimension)) return [];
    const prev = compare === "off" ? null : previousRange(projects, q, compare, zone);
    const [rows, before] = await Promise.all([
      report(projects, q, [q.from], dimension, false, q.filters),
      prev ? report(projects, prev, [prev.from], dimension, false, q.filters) : null,
    ]);
    const earlier = before && new Map(before.map((r) => [r.key, r]));
    return rows
      .map((r): BreakdownRow => ({ key: r.key, totals: toTotals(r), previous: earlier ? toTotals(earlier.get(r.key)) : null }))
      .sort((a, b) => b.totals.sessions - a.totals.sessions);
  },

  pages: async (q) => {
    const rows = await report(await covered(q.projectId), q, [q.from], "path", false, q.filters);
    return rows
      .map(toPage)
      .filter((p) => !q.filters.path || p.path === q.filters.path)
      .sort((a, b) => b.views - a.views);
  },

  realtime: async (projectId) => {
    const projects = await covered(projectId);
    const list = await Promise.all(projects.map(async (p) => unwrap<Realtime>(await supabase().rpc("realtime", { p_project: p.id }))));
    return mergeRealtime(list);
  },

  searchIndex: async (projectId) => {
    const to = Date.now();
    const range = { from: to - 90 * DAY, to };
    const [rows, events] = await Promise.all([
      report(await covered(projectId), range, [range.from], "path", false, {}),
      eventRows({ projectId, ...range, filters: {} }, range, [range.from]),
    ]);
    return { paths: rows.map((r) => r.key), events: events.filter((e) => e.kind === "custom").map((e) => e.name) };
  },

  filterOptions: async (q) => {
    const projects = await covered(q.projectId);
    const values = async (dimension: string) =>
      (await report(projects, q, [q.from], dimension, false, {})).map((r) => r.key).sort();
    const [country, device, browser, channel, campaign, path] = await Promise.all(
      ["country", "device", "browser", "channel", "campaign", "path"].map(values),
    );
    const all = { ...q, filters: {} };
    const [events, clicked] = await Promise.all([
      eventRows(all, q, [q.from]),
      perProject<NamedRow>(q.projectId, q, {}, "clicks"),
    ]);
    const event = [...new Set([...events.filter((e) => e.kind === "custom").map((e) => e.name), ...clicked.slice(0, 50).map((c) => c.name)])].sort();
    return { country: country!, device: device!, browser: browser!, channel: channel!, campaign: campaign!, path: path!, event, plan: [] };
  },

  uptime: async (q) => {
    const projects = await covered(q.projectId);
    const granularity = granularityFor(q);
    const starts = bucketStarts(q, granularity, zoneOf(projects, q.projectId));
    if (!starts.length) return { starts, granularity, monitors: [] };
    const rows = await supabase().rpc("uptime", { p_project: q.projectId, p_starts: starts.map(iso), p_to: iso(q.to) });
    const monitors = unwrap<(Omit<MonitorStats, "series"> & { series: (number | null)[] })[]>(rows);
    return { starts, granularity, monitors: monitors.map((m) => ({ ...m, series: m.series.map((v) => v ?? Number.NaN) })) };
  },

  deployments: async (projectId) => {
    type Row = { id: string; status: Deployment["status"]; environment: string | null; commit_sha: string | null; branch: string | null; url: string | null; started_at: string };
    const rows = unwrap<Row[]>(await supabase().from("deployments").select("*").eq("project_id", projectId).order("started_at", { ascending: false }).limit(50));
    return rows.map((r) => ({ id: r.id, status: r.status, environment: r.environment, commit: r.commit_sha, branch: r.branch, url: r.url, at: Date.parse(r.started_at) }));
  },

  incidents: async (projectId) => {
    type Row = { id: string; monitor_id: string; started_at: string; ended_at: string | null; error: string | null };
    const rows = unwrap<Row[]>(await supabase().from("incidents").select("*").eq("project_id", projectId).order("started_at", { ascending: false }).limit(50));
    return rows.map((r) => ({ id: r.id, monitorId: r.monitor_id, startedAt: Date.parse(r.started_at), endedAt: r.ended_at ? Date.parse(r.ended_at) : null, error: r.error }));
  },

  serviceReadings: async (projectId) => {
    type Row = { connection_id: string; metric: string; value: number | string; unit: ServiceReading["unit"]; recorded_at: string };
    const rows = unwrap<Row[]>(await supabase().from("service_metrics").select("*").eq("project_id", projectId).order("recorded_at", { ascending: false }).limit(200));
    // Newest first, so the first of each figure is the current one.
    const latest = new Map<string, ServiceReading>();
    for (const r of rows) {
      const key = `${r.connection_id}|${r.metric}`;
      if (!latest.has(key)) latest.set(key, { connectionId: r.connection_id, metric: r.metric, value: Number(r.value), unit: r.unit, at: Date.parse(r.recorded_at) });
    }
    return [...latest.values()];
  },

  connect: async ({ id, projectId, provider, name, externalId, secret }) =>
    unwrap<string>(
      await supabase().rpc("connect", { p_id: id, p_project: projectId, p_provider: provider, p_name: name, p_external: externalId, p_secret: secret }),
    ),

  members: async (projectId) => {
    const [{ data }, rows] = await Promise.all([supabase().auth.getUser(), supabase().rpc("members", { p_project: projectId })]);
    return unwrap<{ user_id: string; email: string; role: Member["role"] }[]>(rows).map((r) => ({
      id: r.user_id,
      projectId,
      email: r.email,
      role: r.role,
      self: r.user_id === data.user?.id,
    }));
  },

  invitations: async (projectId) => {
    type Row = { id: string; email: string; role: Member["role"]; expires_at: string };
    const query = supabase().from("invitations").select("id, email, role, expires_at").eq("project_id", projectId).order("created_at");
    return unwrap<Row[]>(await query).map((r) => ({ id: r.id, email: r.email, role: r.role, expiresAt: Date.parse(r.expires_at) }));
  },

  invite: async (projectId, email, role) => unwrap<string>(await supabase().rpc("invite", { p_project: projectId, p_email: email, p_role: role })),

  cancelInvitation: async (id) => void changed(await supabase().from("invitations").delete().eq("id", id).select("id")),

  setRole: async (projectId, userId, role) =>
    void changed(await supabase().from("project_members").update({ role }).eq("project_id", projectId).eq("user_id", userId).select("user_id")),

  removeMember: async (projectId, userId) =>
    void changed(await supabase().from("project_members").delete().eq("project_id", projectId).eq("user_id", userId).select("user_id")),

  shareToken: async (projectId) => unwrap<{ token: string }[]>(await supabase().from("shares").select("token").eq("project_id", projectId))[0]?.token ?? null,

  share: async (projectId) => unwrap<string>(await supabase().rpc("share", { p_project: projectId })),

  unshare: async (projectId) => void changed(await supabase().from("shares").delete().eq("project_id", projectId).select("project_id")),

  adReport: async (q) => {
    const rows = await supabase().rpc("ad_report", { p_project: q.projectId, p_from: iso(q.from), p_to: iso(q.to) });
    return unwrap<AdResult[]>(rows).map((r) => ({ ...r, spend: Number(r.spend) }));
  },

  importAdSpend: async (projectId, rows) => {
    // Uploading the same days again replaces them.
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500).map((r) => ({ ...r, project_id: projectId }));
      unwrap(await supabase().from("ad_spend").upsert(batch));
    }
  },

  clearAdSpend: async (projectId) => void unwrap(await supabase().from("ad_spend").delete().eq("project_id", projectId)),

  replays: async (projectId) => {
    type Row = { id: string; started_at: string; last_at: string; bytes: number; country: string | null; device_type: string | null; browser: string | null; entry_path: string | null };
    return unwrap<Row[]>(await supabase().rpc("replay_list", { p_project: projectId })).map((r) => ({
      id: r.id,
      startedAt: Date.parse(r.started_at),
      lastAt: Date.parse(r.last_at),
      bytes: r.bytes,
      country: r.country,
      device: r.device_type,
      browser: r.browser,
      entryPath: r.entry_path,
    }));
  },

  replayEvents: async (id) => {
    const events: ReplayEvent[] = [];
    // A few chunks at a time: each can be large.
    for (let from = 0; ; from += 20) {
      const rows = unwrap<{ events: ReplayEvent[] }[]>(await supabase().from("replay_chunks").select("events").eq("replay_id", id).order("id").range(from, from + 19));
      for (const row of rows) events.push(...row.events);
      if (rows.length < 20) return events.sort((a, b) => a.timestamp - b.timestamp);
    }
  },

  deleteReplay: async (id) => void changed(await supabase().from("replays").delete().eq("id", id).select("id")),

  deliveries: async (projectId) => {
    const query = supabase().from("notifications").select("*").order("created_at", { ascending: false }).limit(30);
    const rows = unwrap<NotificationRow[]>(await (projectId === "all" ? query : query.eq("project_id", projectId)));
    return rows.map(toDelivery);
  },

  list: async <C extends keyof Collections>(collection: C, projectId: string) => {
    const one = projectId === "all" ? null : projectId;
    if (collection === "keys") {
      const query = supabase().from("project_keys").select("*").order("created_at");
      const rows = unwrap<{ id: string; project_id: string; write_key: string; created_at: string; revoked_at: string | null }[]>(
        await (one ? query.eq("project_id", one) : query),
      );
      return rows.map(
        (r): WriteKey => ({
          id: r.id,
          projectId: r.project_id,
          key: r.write_key,
          createdAt: Date.parse(r.created_at),
          revokedAt: r.revoked_at ? Date.parse(r.revoked_at) : null,
        }),
      ) as Collections[C][];
    }
    if (isSaved(collection)) return (await saved(collection, projectId)) as Collections[C][];
    // The rest are edited in later phases.
    return [];
  },

  goals: async (q, compare) => {
    const projects = await covered(q.projectId);
    const zone = zoneOf(projects, q.projectId);
    const granularity = granularityFor(q);
    const starts = bucketStarts(q, granularity, zone);
    const prev = previousRange(projects, q, compare, zone);
    const [goals, current, before] = await Promise.all([
      saved("goals", q.projectId),
      goalRows(projects, q, starts, q.filters),
      prev ? goalRows(projects, prev, [prev.from], q.filters) : null,
    ]);
    return { starts, granularity, results: toGoalResults(goals, current, before, starts.length) };
  },

  funnel: async (q, steps) => {
    const p_steps = steps.map(({ kind, match }) => ({ kind, match }));
    const rows = await perProject<{ step: number; sessions: number }>(q.projectId, q, q.filters, "funnel", { p_steps });
    return steps.map((_, i) => rows.filter((r) => r.step === i + 1).reduce((sum, r) => sum + r.sessions, 0));
  },

  forms: async (q) => mergeForms(await perProject<FormRow>(q.projectId, q, q.filters, "forms")),

  events: async (q) => {
    const zone = zoneOf(await covered(q.projectId), q.projectId);
    const granularity = granularityFor(q);
    const starts = bucketStarts(q, granularity, zone);
    return { starts, granularity, rows: await eventRows(q, q, starts) };
  },

  clicks: async (q) => counts(await perProject<NamedRow>(q.projectId, q, q.filters, "clicks")),

  clickMap: async (q, path) => {
    type Row = { x: number; y: number; page_height: number | null; name: string };
    const rows = await perProject<Row>(q.projectId, q, q.filters, "click_map", { p_path: path });
    return rows.map((r): ClickPoint => ({ x: r.x, y: r.y, name: r.name, pageHeight: r.page_height ?? undefined }));
  },

  scrollDepth: async (q, path) => {
    type Row = { depth: number; reached: number; views: number };
    const rows = await perProject<Row>(q.projectId, q, q.filters, "scroll_depth", { p_path: path ?? null });
    return [25, 50, 75, 100].map((depth) => {
      const at = rows.filter((r) => r.depth === depth);
      const views = at.reduce((sum, r) => sum + r.views, 0);
      return { depth, share: views ? at.reduce((sum, r) => sum + r.reached, 0) / views : 0 };
    });
  },

  links: async (q, kind) => counts(await perProject<NamedRow>(q.projectId, q, q.filters, "links", { p_kind: kind })),

  pathGraph: async (q, path) => toPathGraph(await perProject<PathRow>(q.projectId, q, q.filters, "path_graph", { p_path: path }), path),

  audience: async (q) => toAudience(await perProject<AudienceRow>(q.projectId, q, q.filters, "audience")),

  // Cohorts always look at the last eight weeks, whatever range is selected.
  retention: async (q) => {
    const now = Date.now();
    const weeks = cohortWeeks(now, zoneOf(await covered(q.projectId), q.projectId));
    const p_weeks = weeks.map((w) => new Date(w).toISOString());
    const rows = await perProject<RetentionRow>(q.projectId, { from: weeks[0]!, to: now }, q.filters, "retention", { p_weeks });
    return toRetention(rows, weeks);
  },

  journeys: async (q) =>
    (await perProject<Journey>(q.projectId, q, q.filters, "journeys")).sort((a, b) => b.start - a.start).slice(0, 60),
  vitals: async (q, compare) => {
    const projects = await covered(q.projectId);
    const zone = zoneOf(projects, q.projectId);
    const granularity = granularityFor(q);
    const starts = bucketStarts(q, granularity, zone);
    const prev = previousRange(projects, q, compare, zone);
    const read = (p_starts: number[], to: number) =>
      p_starts.length
        ? together<VitalRow[]>(projects, "vitals", { p_starts: p_starts.map(iso), p_to: iso(to), p_limits: LIMITS }, q.filters)
        : Promise.resolve([]);
    const [rows, before] = await Promise.all([read(starts, q.to), prev ? read([prev.from], prev.to) : null]);
    return { starts, granularity, vitals: toVitals(rows, before, starts.length) };
  },

  slowPages: async (q, vital) =>
    together<SlowPage[]>(await covered(q.projectId), "slow_pages", { p_from: iso(q.from), p_to: iso(q.to), p_vital: vital }, q.filters),

  errors: async (q) => {
    const projects = await covered(q.projectId);
    const granularity = granularityFor(q);
    const starts = bucketStarts(q, granularity, zoneOf(projects, q.projectId));
    if (!starts.length) return { starts, granularity, groups: [], sessions: 0 };
    const rows = await together<ErrorRows>(projects, "error_groups", { p_starts: starts.map(iso), p_to: iso(q.to) }, q.filters);
    return { starts, granularity, sessions: rows.sessions, groups: toErrorGroups(rows.groups) };
  },
  admin: notYet,
  exportData: notYet,
  save: async (collection, item) => {
    if (!isSaved(collection)) return notYet();
    unwrap(await supabase().from(collection).upsert(toRow(collection, item as Saved[typeof collection])));
  },

  remove: async (collection, id) => {
    if (!isSaved(collection)) return notYet();
    // The access rules skip rows without an error, so ask what was deleted.
    const rows = unwrap<unknown[]>(await supabase().from(collection).delete().eq("id", id).select("id"));
    if (!rows.length) throw new Error("This could not be deleted.");
  },
};
