// Turns database rows into the shapes the interface uses. No network here, so it can be unit tested.
import type { PageStats, Totals } from "@/lib/aggregate";
import type { Realtime } from "../source";
import type { Project } from "../types";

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
  createdAt: Date.parse(row.created_at),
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

/** Conversions and revenue arrive with goals in Phase 4, and are zero until then. */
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
