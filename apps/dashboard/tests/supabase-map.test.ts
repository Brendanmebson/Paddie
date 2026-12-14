import { describe, expect, it } from "vitest";
import {
  fromRow,
  toErrorGroups,
  toVitals,
  toAudience,
  toRetention,
  type RetentionRow,
  mergeCounts,
  mergeEvents,
  mergeForms,
  mergeRealtime,
  mergeRows,
  toGoalResults,
  toPage,
  toPathGraph,
  toRow,
  toTotals,
  withGoals,
  type GoalRow,
  type ReportRow,
} from "@/data/supabase/map";

const row = (over: Partial<ReportRow> = {}): ReportRow => ({
  bucket: 0, key: "", users: 3, sessions: 4, pageviews: 5, bounces: 2, duration_ms: 77000, entrances: 0, exits: 0, ...over,
});

describe("report rows", () => {
  it("turns counts into the headline metrics", () => {
    expect(toTotals(row())).toMatchObject({ users: 3, sessions: 4, pageviews: 5, bounceRate: 0.5, avgDuration: 19.25, pagesPerSession: 1.25 });
  });

  it("reads a missing row as zero, not as a division by zero", () => {
    expect(toTotals(undefined)).toMatchObject({ users: 0, sessions: 0, bounceRate: 0, avgDuration: 0 });
  });

  it("adds up projects by bucket and key", () => {
    const merged = mergeRows([[row(), row({ bucket: 1 })], [row({ users: 1, sessions: 1 })]]);
    expect(merged.map((r) => [r.bucket, r.users, r.sessions])).toEqual([[0, 4, 5], [1, 3, 4]]);
  });

  it("works out time on page and bounce rate from entrances", () => {
    expect(toPage(row({ key: "/", pageviews: 4, duration_ms: 20000, entrances: 2, bounces: 1, exits: 3 }))).toEqual({
      path: "/", views: 4, visitors: 3, avgTime: 5, entrances: 2, exits: 3, bounceRate: 0.5,
    });
  });
});

it("combines live figures from several projects", () => {
  const one = { activeNow: 1, perMinute: [{ at: 1, pageviews: 1 }], pages: [{ path: "/", views: 1, visitors: 1 }], events: [], countries: [{ name: "Ghana", visitors: 1 }], feed: [] };
  const both = mergeRealtime([one, one]);
  expect(both).toMatchObject({ activeNow: 2, perMinute: [{ at: 1, pageviews: 2 }], pages: [{ path: "/", views: 2, visitors: 2 }] });
  expect(both.countries).toEqual([{ name: "Ghana", visitors: 2 }]);
});

it("adds up the same element or event across projects", () => {
  const click = { name: "Buy", detail: "/", count: 2, sessions: 1 };
  expect(mergeCounts([click, click])).toEqual([{ name: "Buy", detail: "/", count: 4, sessions: 2 }]);
  const event = { name: "signup", kind: "custom", count: 1, users: 1, series: [0, 1] };
  expect(mergeEvents([event, event])[0]).toMatchObject({ count: 2, users: 2, series: [0, 2] });
});

it("draws the busiest pages before and after, and adds up the rest", () => {
  const rows = ["/a", "/b", "/c", "/d", "/e", "/f", "/g"].map((path, i) => ({ side: "after" as const, path, count: 10 - i }));
  const graph = toPathGraph([...rows, { side: "before", path: "Entrance", count: 3 }], "/");
  expect(graph.links).toHaveLength(7);
  expect(graph.links.at(-1)).toMatchObject({ source: "/", target: "Other pages\u0001next", value: 9 });
  expect(graph.links[0]).toEqual({ source: "Entrance\u0001prev", target: "/", value: 3 });
});

describe("goal figures", () => {
  const goal = { id: "g", projectId: "p", name: "Signup", kind: "event" as const, match: "signup", value: 5 };
  // Position 0 is the whole range, then one per chart bucket.
  const rows: GoalRow[] = [
    { goal_id: "g", conversions: [2, 2, 0], value: [10, 10, 0], sessions: null },
    { goal_id: null, conversions: [2, 2, 0], value: [0, 0, 0], sessions: [8, 4, 4] },
  ];

  it("adds conversions, rate and revenue to a bucket", () => {
    expect(withGoals(toTotals(row()), rows, 1, false)).toMatchObject({ conversions: 2, conversionRate: 0.5, revenue: 10 });
    expect(withGoals(toTotals(row()), rows, 2, false)).toMatchObject({ conversions: 0, conversionRate: 0 });
  });

  it("gives no combined revenue, since currencies differ", () => {
    expect(withGoals(toTotals(row()), [...rows, ...rows], 0, true)).toMatchObject({ conversions: 4, conversionRate: 0.25, revenue: Number.NaN });
  });

  it("measures each goal against its own project, and against before", () => {
    const current = new Map([["p", rows]]);
    const previous = new Map<string, GoalRow[]>([["p", [{ goal_id: null, conversions: [0], value: [0], sessions: [4] }]]]);
    const unused = { ...goal, id: "h" };
    expect(toGoalResults([goal, unused, { ...goal, projectId: "other" }], current, previous, 2)).toEqual([
      { goal, conversions: 2, rate: 0.25, value: 10, previousRate: 0, series: [2, 0] },
      { goal: unused, conversions: 0, rate: 0, value: 0, previousRate: 0, series: [0, 0] },
    ]);
    expect(toGoalResults([goal], current, null, 2)[0]?.previousRate).toBeNull();
  });
});

it("stores saved items under project_id, and reads them back", () => {
  const goal = { id: "g", projectId: "p", name: "Thanks", kind: "url" as const, match: "/thanks", value: 0 };
  expect(toRow("goals", goal)).toEqual({ id: "g", project_id: "p", name: "Thanks", kind: "url", match: "/thanks", value: 0 });
  expect(fromRow("goals", { ...toRow("goals", goal), value: null })).toEqual(goal);
});

it("adds up forms of the same name, busiest first", () => {
  const rows = [{ form: "news", success: 1, failure: 0 }, { form: "contact", success: 1, failure: 1 }, { form: "contact", success: 2, failure: 0 }];
  expect(mergeForms(rows)).toEqual([{ form: "contact", success: 3, failure: 1 }, { form: "news", success: 1, failure: 0 }]);
});

describe("audience figures", () => {
  const audience = { identified: false, durations: [1, 2, 0, 0, 0, 0], frequency: [3, 0, 0, 0, 0], firstTime: 3, returning: 0 };

  it("adds up projects, and is identified if any of them is", () => {
    const sum = toAudience([audience, { ...audience, identified: true, returning: 2 }]);
    expect(sum).toMatchObject({ identified: true, firstTimeOnly: 6, returningVisitors: 2 });
    expect(sum.durationBuckets.slice(0, 2)).toEqual([{ label: "Under 10s", sessions: 2 }, { label: "10 to 30s", sessions: 4 }]);
    expect(sum.frequency[0]).toEqual({ label: "1 session", visitors: 6 });
  });

  it("turns cohort counts into shares, leaving future weeks and empty cohorts blank", () => {
    const row: RetentionRow = { identified: true, sizes: [4, 0, 1], returned: [[4, 2, 1], [0, 0], [1]], days: [[1, 4], [0, 0], [0, 0]] };
    const other: RetentionRow = { identified: true, sizes: [4, 0, 0], returned: [[4, 0, 1], [0, 0], [0]], days: [[2, 4], [0, 0], [0, 0]] };
    const result = toRetention([row, other], [10, 20, 30]);
    expect(result.cohorts).toEqual([
      { start: 10, size: 8, weeks: [1, 0.25, 0.25] },
      { start: 20, size: 0, weeks: [null, null, null] },
      { start: 30, size: 1, weeks: [1, null, null] },
    ]);
    expect(result).toMatchObject({ day1: 3 / 8, day7: null, day30: null });
  });
});

describe("performance figures", () => {
  const lcp = { name: "LCP" as const, samples: 8, p75: 3500, p95: 4500, good: 4, poor: 1, series: [3000, null] };

  it("gives all five metrics, with nothing where nothing was measured", () => {
    const [first, second] = toVitals([lcp], [], 2);
    expect(first).toEqual({
      name: "LCP", p75: 3500, p95: 4500, previousP75: Number.NaN,
      distribution: { good: 0.5, needsImprovement: 0.375, poor: 0.125 },
      series: [3000, Number.NaN],
    });
    expect(second).toMatchObject({ name: "INP", p75: Number.NaN, previousP75: Number.NaN, distribution: { good: 0, poor: 0 } });
    expect(toVitals([lcp], null, 1)).toHaveLength(5);
    expect(toVitals([lcp], null, 1)[0]?.previousP75).toBeNull();
  });

  it("names each error group, and keeps a stack only when there is one", () => {
    const group = { message: "boom", source: "/app.js:3", count: 1, sessions: 1, firstSeen: 1, lastSeen: 2, series: [1] };
    expect(toErrorGroups([{ ...group, stack: null }])).toEqual([{ ...group, id: "boom|/app.js:3" }]);
    expect(toErrorGroups([{ ...group, stack: "at x" }])[0]?.stack).toBe("at x");
  });
});

it("keeps a report's schedule, and a dashboard's default flag, through a row and back", () => {
  const report = {
    id: "r", projectId: "p", name: "Weekly", createdAt: Date.parse("2026-03-09T08:00:00Z"),
    config: { dimension: "country" as const, metrics: ["sessions" as const], chart: "table" as const, filters: {} },
    schedule: { every: "week" as const, hour: 8, channel: "email" as const, target: "me@example.com" },
  };
  expect(fromRow("reports", toRow("reports", report))).toEqual(report);
  const plain = { ...report, schedule: undefined };
  expect(toRow("reports", plain)).toMatchObject({ send_every: null, channel: null, target: null });
  expect(fromRow("reports", toRow("reports", plain))).toEqual(plain);

  const dashboard = { id: "d", projectId: "p", name: "Weekly", isDefault: true, layout: [] };
  expect(fromRow("dashboards", toRow("dashboards", dashboard))).toEqual(dashboard);
});
