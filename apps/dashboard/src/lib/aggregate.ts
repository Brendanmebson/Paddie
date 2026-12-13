import type { VitalName } from "@paddie/shared";
import type { DimensionId, Filters, Goal, MetricId, Session } from "@/data/types";

export type Totals = Record<MetricId, number>;

export const isBounce = (s: Session) => s.pages.length === 1 && s.duration < 10;

export function matchesGoal(session: Session, goal: Pick<Goal, "kind" | "match">): boolean {
  return goalHitAt(session, goal, 0) !== null;
}

/** Time of the first hit of a goal at or after `after`, or null. */
export function goalHitAt(session: Session, goal: Pick<Goal, "kind" | "match">, after: number): number | null {
  const hit =
    goal.kind === "url"
      ? session.pages.find((p) => p.at >= after && p.path === goal.match)
      : session.events.find((e) => e.at >= after && e.name === goal.match && e.ok !== false);
  return hit ? hit.at : null;
}

/**
 * Headline metrics for a set of sessions. A conversion is a session that completes a goal,
 * counted once per goal. Value comes from the event when it carries one, else from the goal.
 */
export function totals(sessions: readonly Session[], goals: readonly Goal[]): Totals {
  const users = new Set<string>();
  const newUsers = new Set<string>();
  let pageviews = 0;
  let bounces = 0;
  let duration = 0;
  let conversions = 0;
  let converted = 0;
  let revenue = 0;

  for (const s of sessions) {
    users.add(s.visitorId);
    if (s.isNew) newUsers.add(s.visitorId);
    pageviews += s.pages.length;
    duration += s.duration;
    if (isBounce(s)) bounces += 1;
    let any = false;
    for (const goal of goals) {
      if (!matchesGoal(s, goal)) continue;
      any = true;
      conversions += 1;
      const carried = s.events.reduce((sum, e) => (e.name === goal.match ? sum + (e.value ?? 0) : sum), 0);
      revenue += carried || goal.value;
    }
    if (any) converted += 1;
  }

  const count = sessions.length;
  return {
    users: users.size,
    newUsers: newUsers.size,
    sessions: count,
    pageviews,
    bounceRate: count ? bounces / count : 0,
    avgDuration: count ? duration / count : 0,
    pagesPerSession: count ? pageviews / count : 0,
    conversions,
    conversionRate: count ? converted / count : 0,
    revenue,
  };
}

/** Index of the last start that is <= value, or -1. `starts` must be ascending. */
export function bucketIndex(starts: readonly number[], value: number): number {
  let low = 0;
  let high = starts.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((starts[mid] as number) <= value) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

export function bucketSessions(sessions: readonly Session[], starts: readonly number[]): Session[][] {
  const buckets: Session[][] = starts.map(() => []);
  for (const s of sessions) buckets[bucketIndex(starts, s.start)]?.push(s);
  return buckets;
}

export function dimensionValue(s: Session, dimension: Exclude<DimensionId, "date" | "path">): string {
  switch (dimension) {
    case "entry":
      return s.pages[0]?.path ?? "";
    case "exit":
      return s.pages[s.pages.length - 1]?.path ?? "";
    case "referrer":
      return s.referrer;
    case "search":
      return s.searchQuery;
    case "source":
    case "medium":
    case "campaign":
    case "term":
    case "content":
      return s.utm?.[dimension] ?? "";
    default:
      return s[dimension];
  }
}

/** Sessions grouped by a dimension. A session counts once for each distinct page it viewed. */
export function groupBy(
  sessions: readonly Session[],
  dimension: Exclude<DimensionId, "date">,
): Map<string, Session[]> {
  const groups = new Map<string, Session[]>();
  const add = (key: string, s: Session) => {
    if (!key) return;
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  };
  for (const s of sessions) {
    if (dimension === "path") for (const path of new Set(s.pages.map((p) => p.path))) add(path, s);
    else add(dimensionValue(s, dimension), s);
  }
  return groups;
}

export function matchesFilters(s: Session, f: Filters): boolean {
  if (f.country && s.country !== f.country) return false;
  if (f.device && s.device !== f.device) return false;
  if (f.browser && s.browser !== f.browser) return false;
  if (f.channel && s.channel !== f.channel) return false;
  if (f.campaign && s.utm?.campaign !== f.campaign) return false;
  if (f.path && !s.pages.some((p) => p.path === f.path)) return false;
  if (f.event && !s.events.some((e) => e.name === f.event)) return false;
  if (f.plan && !s.events.some((e) => e.kind === "custom" && e.detail === f.plan)) return false;
  return true;
}

export type PageStats = {
  path: string;
  views: number;
  visitors: number;
  avgTime: number;
  entrances: number;
  exits: number;
  bounceRate: number;
};

export function pageStats(sessions: readonly Session[]): PageStats[] {
  type Acc = { views: number; visitors: Set<string>; time: number; entrances: number; exits: number; bounces: number };
  const map = new Map<string, Acc>();
  for (const s of sessions) {
    s.pages.forEach((p, i) => {
      let a = map.get(p.path);
      if (!a) {
        a = { views: 0, visitors: new Set(), time: 0, entrances: 0, exits: 0, bounces: 0 };
        map.set(p.path, a);
      }
      a.views += 1;
      a.visitors.add(s.visitorId);
      a.time += p.seconds;
      if (i === 0) {
        a.entrances += 1;
        if (isBounce(s)) a.bounces += 1;
      }
      if (i === s.pages.length - 1) a.exits += 1;
    });
  }
  return [...map.entries()]
    .map(([path, a]) => ({
      path,
      views: a.views,
      visitors: a.visitors.size,
      avgTime: a.views ? a.time / a.views : 0,
      entrances: a.entrances,
      exits: a.exits,
      bounceRate: a.entrances ? a.bounces / a.entrances : 0,
    }))
    .sort((a, b) => b.views - a.views);
}

/** Sessions reaching each step, in order. A step only counts after the previous one. */
export function funnelCounts(sessions: readonly Session[], steps: readonly Pick<Goal, "kind" | "match">[]): number[] {
  const counts = steps.map(() => 0);
  for (const s of sessions) {
    let after = 0;
    for (let i = 0; i < steps.length; i++) {
      const at = goalHitAt(s, steps[i] as Pick<Goal, "kind" | "match">, after);
      if (at === null) break;
      counts[i] = (counts[i] as number) + 1;
      after = at;
    }
  }
  return counts;
}

/** Nearest-rank percentile. `p` is between 0 and 100. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] as number;
}

export function rateVitals(
  values: readonly number[],
  thresholds: { good: number; poor: number },
): { good: number; needsImprovement: number; poor: number } {
  let good = 0;
  let poor = 0;
  for (const v of values) {
    if (v <= thresholds.good) good += 1;
    else if (v > thresholds.poor) poor += 1;
  }
  const n = values.length || 1;
  return { good: good / n, needsImprovement: (values.length - good - poor) / n, poor: poor / n };
}

export function vitalValues(sessions: readonly Session[], name: VitalName): number[] {
  const out: number[] = [];
  for (const s of sessions) for (const p of s.pages) out.push(p.vitals[name]);
  return out;
}

export type CohortRow = { start: number; size: number; weeks: (number | null)[] };

/** Weekly retention: the share of a cohort that returns in week N after its first week. */
export function cohorts(sessions: readonly Session[], weekStarts: readonly number[], now: number): CohortRow[] {
  const firstWeek = new Map<string, number>();
  const active = new Map<string, Set<number>>();
  for (const s of sessions) {
    const week = bucketIndex(weekStarts, s.start);
    if (week < 0) continue;
    // Only visitors whose first ever session falls in the window belong to a cohort.
    if (s.isNew) firstWeek.set(s.visitorId, week);
    let weeks = active.get(s.visitorId);
    if (!weeks) active.set(s.visitorId, (weeks = new Set()));
    weeks.add(week);
  }
  return weekStarts.map((start, cohort) => {
    const members = [...firstWeek.entries()].filter(([, w]) => w === cohort).map(([id]) => id);
    const weeks = weekStarts.map((_, offset) => {
      const target = weekStarts[cohort + offset];
      if (target === undefined || target > now || members.length === 0) return null;
      return members.filter((id) => active.get(id)?.has(cohort + offset)).length / members.length;
    });
    return { start, size: members.length, weeks };
  });
}

/** Share of new visitors (first seen at least `day` days ago) who came back exactly `day` days later. */
export function dayRetention(sessions: readonly Session[], day: number, now: number): number | null {
  const DAY_MS = 86_400_000;
  const first = new Map<string, number>();
  for (const s of sessions) if (s.isNew) first.set(s.visitorId, s.start);
  const returned = new Set<string>();
  for (const s of sessions) {
    const start = first.get(s.visitorId);
    if (start === undefined || s.isNew) continue;
    if (Math.floor((s.start - start) / DAY_MS) === day) returned.add(s.visitorId);
  }
  let eligible = 0;
  let back = 0;
  for (const [id, start] of first) {
    if (now - start < (day + 1) * DAY_MS) continue;
    eligible += 1;
    if (returned.has(id)) back += 1;
  }
  return eligible ? back / eligible : null;
}

export function histogram(values: readonly number[], edges: readonly number[]): number[] {
  const counts = edges.map(() => 0);
  for (const v of values) {
    const i = bucketIndex(edges, v);
    if (i >= 0) counts[i] = (counts[i] as number) + 1;
  }
  return counts;
}
