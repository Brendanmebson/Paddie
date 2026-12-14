// Turns database rows into the shapes the interface uses. No network here, so it can be unit tested.
import { VITALS, type VitalName } from "@paddie/shared";
import type { PageStats, Totals } from "@/lib/aggregate";
import type { Audience, CountRow, ErrorGroup, EventRow, FormRow, GoalResult, PathGraph, Realtime, Retention, VitalResult } from "../source";
import type { Annotation, Funnel, Goal, Project, Segment, Alert, Connection, Dashboard, Delivery, Monitor, SavedReport } from "../types";

export type ReportRow = {
  bucket: number;
  key: string;
  users: number;
  sessions: number;
  pageviews: number;
  bounces: number;
  duration_ms: number;
  entrances: number;
  exits: number;
};

export type ProjectRow = {
  id: string;
  name: string;
  primary_domain: string;
  allowed_origins: string[];
  timezone: string;
  currency: string;
  plan: Project["plan"];
  retention_days: number;
  created_at: string;
  replay?: boolean;
};

export const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  domain: row.primary_domain,
  allowedOrigins: row.allowed_origins,
  timezone: row.timezone,
  currency: row.currency,
  plan: row.plan,
  retentionDays: row.retention_days,
  createdAt: Date.parse(row.created_at!),
  replay: row.replay,
});

const FIGURES = ["users", "sessions", "pageviews", "bounces", "duration_ms", "entrances", "exits"] as const;

/** Adds up several projects. Their visitors are on different sites, so those add up too. */
export function mergeRows(lists: readonly (readonly ReportRow[])[]): ReportRow[] {
  const merged = new Map<string, ReportRow>();
  for (const row of lists.flat()) {
    const id = `${row.bucket}\u0000${row.key}`;
    const into = merged.get(id);
    if (!into) merged.set(id, { ...row });
    else for (const figure of FIGURES) into[figure] += row[figure];
  }
  return [...merged.values()];
}

/** Conversions and revenue come from the goals, added by `withGoals`. */
export function toTotals(row: ReportRow | undefined): Totals {
  const sessions = row?.sessions ?? 0;
  const per = (value: number) => (sessions ? value / sessions : 0);
  return {
    users: row?.users ?? 0,
    newUsers: 0,
    sessions,
    pageviews: row?.pageviews ?? 0,
    bounceRate: per(row?.bounces ?? 0),
    avgDuration: per((row?.duration_ms ?? 0) / 1000),
    pagesPerSession: per(row?.pageviews ?? 0),
    conversions: 0,
    conversionRate: 0,
    revenue: 0,
  };
}

export type VitalRow = {
  name: VitalName;
  samples: number;
  p75: number;
  p95: number;
  good: number;
  poor: number;
  series: (number | null)[];
};

/** All five metrics, with NaN where nothing was measured. */
export function toVitals(rows: readonly VitalRow[], previous: readonly VitalRow[] | null, buckets: number): VitalResult[] {
  return VITALS.map((name) => {
    const row = rows.find((r) => r.name === name);
    const share = (count: number) => (row?.samples ? count / row.samples : 0);
    return {
      name,
      p75: row?.p75 ?? Number.NaN,
      p95: row?.p95 ?? Number.NaN,
      previousP75: previous ? (previous.find((r) => r.name === name)?.p75 ?? Number.NaN) : null,
      distribution: {
        good: share(row?.good ?? 0),
        needsImprovement: share(row ? row.samples - row.good - row.poor : 0),
        poor: share(row?.poor ?? 0),
      },
      series: Array.from({ length: buckets }, (_, i) => row?.series[i] ?? Number.NaN),
    };
  });
}

export type ErrorRows = { sessions: number; groups: (Omit<ErrorGroup, "id" | "stack"> & { stack: string | null })[] };

export const toErrorGroups = (rows: ErrorRows["groups"]): ErrorGroup[] =>
  rows.map(({ stack, ...group }) => ({ ...group, id: `${group.message}|${group.source}`, ...(stack && { stack }) }));

/** The duration and frequency buckets, in the order the database counts them. */
const DURATIONS = ["Under 10s", "10 to 30s", "30s to 1m", "1 to 3m", "3 to 10m", "10m or more"];
const FREQUENCY = ["1 session", "2 sessions", "3 sessions", "4 to 5", "6 or more"];

export type AudienceRow = { identified: boolean; durations: number[]; frequency: number[]; firstTime: number; returning: number };

/** Adds up several projects. A visitor on one site is a different visitor on another. */
export function toAudience(rows: readonly AudienceRow[]): Audience {
  const sum = (pick: (row: AudienceRow) => number | undefined) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
  return {
    identified: rows.some((r) => r.identified),
    durationBuckets: DURATIONS.map((label, i) => ({ label, sessions: sum((r) => r.durations[i]) })),
    frequency: FREQUENCY.map((label, i) => ({ label, visitors: sum((r) => r.frequency[i]) })),
    firstTimeOnly: sum((r) => r.firstTime),
    returningVisitors: sum((r) => r.returning),
  };
}

/** Counts, not shares, so that projects can be added up. `days` holds [came back, could have] for day 1, 7 and 30. */
export type RetentionRow = { identified: boolean; sizes: number[]; returned: number[][]; days: [number, number][] };

export function toRetention(rows: readonly RetentionRow[], weeks: readonly number[]): Retention {
  const sum = (pick: (row: RetentionRow) => number | undefined) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
  const day = (i: number) => {
    const eligible = sum((r) => r.days[i]?.[1]);
    return eligible ? sum((r) => r.days[i]?.[0]) / eligible : null;
  };
  return {
    identified: rows.some((r) => r.identified),
    cohorts: weeks.map((start, cohort) => {
      const size = sum((r) => r.sizes[cohort]);
      // Weeks that have not started yet, and cohorts nobody is in, have no share.
      return { start, size, weeks: weeks.map((_, after) => (size && cohort + after < weeks.length ? sum((r) => r.returned[cohort]?.[after]) / size : null)) };
    }),
    day1: day(0),
    day7: day(1),
    day30: day(2),
  };
}

/** A goal's row, or the row without one. Position 0 is the whole range, then one per chart bucket. */
export type GoalRow = { goal_id: string | null; conversions: number[]; value: number[]; sessions: number[] | null };

/**
 * Adds the goal figures for one bucket. `rows` may cover several projects, whose goal values are in
 * different currencies, so a combined revenue would be meaningless.
 */
export function withGoals(totals: Totals, rows: readonly GoalRow[], bucket: number, combined: boolean): Totals {
  let conversions = 0;
  let revenue = 0;
  let converted = 0;
  let sessions = 0;
  for (const row of rows) {
    if (row.goal_id) {
      conversions += row.conversions[bucket] ?? 0;
      revenue += row.value[bucket] ?? 0;
    } else {
      converted += row.conversions[bucket] ?? 0;
      sessions += row.sessions?.[bucket] ?? 0;
    }
  }
  return { ...totals, conversions, conversionRate: sessions ? converted / sessions : 0, revenue: combined ? Number.NaN : revenue };
}

/** Each goal's figures, measured against the sessions of its own project. */
export function toGoalResults(
  goals: readonly Goal[],
  current: ReadonlyMap<string, readonly GoalRow[]>,
  previous: ReadonlyMap<string, readonly GoalRow[]> | null,
  buckets: number,
): GoalResult[] {
  const of = (rows: readonly GoalRow[], goal: Goal) => {
    const row = rows.find((r) => r.goal_id === goal.id);
    const sessions = rows.find((r) => r.goal_id === null)?.sessions?.[0] ?? 0;
    const conversions = row?.conversions[0] ?? 0;
    return { row, conversions, rate: sessions ? conversions / sessions : 0 };
  };
  return goals.flatMap((goal) => {
    const rows = current.get(goal.projectId);
    if (!rows) return [];
    const { row, conversions, rate } = of(rows, goal);
    const before = previous?.get(goal.projectId);
    return [
      {
        goal,
        conversions,
        rate,
        value: row?.value[0] ?? 0,
        previousRate: before ? of(before, goal).rate : null,
        series: Array.from({ length: buckets }, (_, i) => row?.conversions[i + 1] ?? 0),
      },
    ];
  });
}

/** The collections that are stored as rows of the same name, with `projectId` as `project_id`. */
export type Saved = {
  goals: Goal;
  funnels: Funnel;
  annotations: Annotation;
  segments: Segment;
  alerts: Alert;
  reports: SavedReport;
  dashboards: Dashboard;
  monitors: Monitor;
  connections: Connection;
};

export const isSaved = (collection: string): collection is keyof Saved =>
  ["goals", "funnels", "annotations", "segments", "alerts", "reports", "dashboards", "monitors", "connections"].includes(collection);

/** What each list is sorted by. */
export const ORDER: Record<keyof Saved, string> = {
  goals: "name", funnels: "name", annotations: "date", segments: "name", alerts: "metric", reports: "name", dashboards: "name",
  monitors: "url", connections: "created_at",
};

type Row = Record<string, unknown> & { project_id: string };

export function toRow<C extends keyof Saved>(collection: C, item: Saved[C]): Row {
  if (collection === "reports") {
    const { id, projectId, name, createdAt, config, schedule } = item as SavedReport;
    return {
      id, name, config, project_id: projectId, kind: config.chart, created_at: new Date(createdAt).toISOString(),
      send_every: schedule?.every ?? null, send_hour: schedule?.hour ?? 8, channel: schedule?.channel ?? null, target: schedule?.target ?? null,
    };
  }
  if (collection === "dashboards") {
    const { projectId, isDefault, ...rest } = item as Dashboard;
    return { ...rest, project_id: projectId, is_default: isDefault };
  }
  if (collection === "monitors") {
    const { projectId, expectedStatus, intervalSeconds, timeoutMs, ...rest } = item as Monitor;
    return { ...rest, project_id: projectId, expected_status: expectedStatus, interval_seconds: intervalSeconds, timeout_ms: timeoutMs };
  }
  const { projectId, ...rest } = item;
  return { ...rest, project_id: projectId };
}

export function fromRow<C extends keyof Saved>(collection: C, { project_id, ...rest }: Row): Saved[C] {
  const row = rest as { value?: number | null; threshold?: number | string; id?: string; name?: string; config?: unknown; created_at?: string; send_every?: string | null; send_hour?: number; channel?: string; target?: string };
  let item: Record<string, unknown> = { ...row, projectId: project_id };
  // A goal without a value is stored as null.
  if (collection === "goals") item.value = Number(row.value ?? 0);
  if (collection === "alerts") item.threshold = Number(row.threshold);
  if (collection === "dashboards") {
    const { is_default, ...others } = item;
    item = { ...others, isDefault: is_default };
  }
  if (collection === "reports") {
    item = {
      id: row.id, projectId: project_id, name: row.name, config: row.config, createdAt: Date.parse(row.created_at!),
      ...(row.send_every && { schedule: { every: row.send_every, hour: row.send_hour, channel: row.channel, target: row.target } }),
    };
  }
  if (collection === "monitors") {
    const { expected_status, interval_seconds, timeout_ms, ...others } = item;
    item = { ...others, expectedStatus: expected_status, intervalSeconds: interval_seconds, timeoutMs: timeout_ms };
  }
  if (collection === "connections") {
    const { external_id, last_synced_at, ...others } = item;
    delete others.created_at;
    item = { ...others, externalId: external_id, lastSyncedAt: last_synced_at ? Date.parse(last_synced_at as string) : null };
  }
  return item as unknown as Saved[C];
}

export type NotificationRow = {
  id: string;
  project_id: string;
  kind: Delivery["kind"];
  channel: Delivery["channel"];
  created_at: string;
  sent_at: string | null;
  error: string | null;
  payload: Delivery["payload"];
};

export const toDelivery = (row: NotificationRow): Delivery => ({
  id: row.id,
  projectId: row.project_id,
  kind: row.kind,
  channel: row.channel,
  at: Date.parse(row.created_at),
  sent: row.sent_at !== null,
  error: row.error,
  payload: row.payload,
});

export const toPage = (row: ReportRow): PageStats => ({
  path: row.key,
  views: row.pageviews,
  visitors: row.users,
  avgTime: row.pageviews ? row.duration_ms / 1000 / row.pageviews : 0,
  entrances: row.entrances,
  exits: row.exits,
  bounceRate: row.entrances ? row.bounces / row.entrances : 0,
});

function addUp<T extends object>(items: readonly T[], key: keyof T, figures: readonly (keyof T)[]): T[] {
  const merged = new Map<unknown, Record<keyof T, unknown>>();
  for (const item of items) {
    const into = merged.get(item[key]);
    if (!into) merged.set(item[key], { ...item });
    else for (const figure of figures) into[figure] = (into[figure] as number) + (item[figure] as number);
  }
  return [...merged.values()] as T[];
}

export function mergeRealtime(list: readonly Realtime[]): Realtime {
  return {
    activeNow: list.reduce((sum, r) => sum + r.activeNow, 0),
    perMinute: addUp(list.flatMap((r) => r.perMinute), "at", ["pageviews"]).sort((a, b) => a.at - b.at).slice(-30),
    pages: addUp(list.flatMap((r) => r.pages), "path", ["views", "visitors"]).sort((a, b) => b.views - a.views),
    events: addUp(list.flatMap((r) => r.events), "name", ["count"]).sort((a, b) => b.count - a.count),
    countries: addUp(list.flatMap((r) => r.countries), "name", ["visitors"]).sort((a, b) => b.visitors - a.visitors),
    feed: list.flatMap((r) => r.feed).sort((a, b) => b.at - a.at).slice(0, 40),
  };
}

export const mergeForms = (rows: readonly FormRow[]): FormRow[] =>
  addUp(rows, "form", ["success", "failure"]).sort((a, b) => b.success + b.failure - a.success - a.failure || a.form.localeCompare(b.form));

export function mergeCounts(rows: readonly CountRow[]): CountRow[] {
  const merged = new Map<string, CountRow>();
  for (const row of rows) {
    const id = `${row.name}\u0000${row.detail}`;
    const into = merged.get(id);
    if (!into) merged.set(id, { ...row });
    else {
      into.count += row.count;
      into.sessions += row.sessions;
    }
  }
  return [...merged.values()].sort((a, b) => b.count - a.count);
}

export function mergeEvents(rows: readonly EventRow[]): EventRow[] {
  const merged = new Map<string, EventRow>();
  for (const row of rows) {
    const id = `${row.name}\u0000${row.kind}`;
    const into = merged.get(id);
    if (!into) merged.set(id, { ...row, series: [...row.series] });
    else {
      into.count += row.count;
      into.users += row.users;
      into.series = into.series.map((value, i) => value + (row.series[i] ?? 0));
    }
  }
  return [...merged.values()].sort((a, b) => b.count - a.count);
}

export type PathRow = { side: "before" | "after"; path: string; count: number };

/** The five busiest pages on each side of one page, with the rest added together. */
export function toPathGraph(rows: readonly PathRow[], path: string): PathGraph {
  const top = (side: PathRow["side"]) => {
    const totals = new Map<string, number>();
    for (const r of rows) if (r.side === side) totals.set(r.path, (totals.get(r.path) ?? 0) + r.count);
    const sorted = [...totals].sort((a, b) => b[1] - a[1]);
    const rest = sorted.slice(5).reduce((sum, [, count]) => sum + count, 0);
    return rest ? [...sorted.slice(0, 5), ["Other pages", rest] as [string, number]] : sorted;
  };
  // Sankey nodes must be unique, so the two sides carry a suffix that labels strip off.
  const links = [
    ...top("before").map(([name, value]) => ({ source: `${name}\u0001prev`, target: path, value })),
    ...top("after").map(([name, value]) => ({ source: path, target: `${name}\u0001next`, value })),
  ];
  return { nodes: [...new Set(links.flatMap((l) => [l.source, l.target]))].map((name) => ({ name })), links };
}
