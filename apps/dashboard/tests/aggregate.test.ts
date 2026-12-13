import { describe, expect, it } from "vitest";
import type { Goal, Session } from "@/data/types";
import {
  bucketIndex,
  bucketSessions,
  cohorts,
  dayRetention,
  funnelCounts,
  groupBy,
  histogram,
  matchesFilters,
  pageStats,
  percentile,
  rateVitals,
  totals,
} from "@/lib/aggregate";

const DAY = 86_400_000;
const vitals = { LCP: 2000, INP: 100, CLS: 0.05, FCP: 1000, TTFB: 300 };

function session(id: string, visitorId: string, start: number, paths: [string, number][], extra: Partial<Session> = {}): Session {
  let at = start;
  const pages = paths.map(([path, seconds]) => {
    const page = { path, at, seconds, scroll: 50 as const, vitals };
    at += seconds * 1000;
    return page;
  });
  return {
    id,
    projectId: "p",
    visitorId,
    isNew: true,
    start,
    duration: paths.reduce((sum, [, s]) => sum + s, 0),
    country: "Nigeria",
    region: "Lagos",
    city: "Lagos",
    device: "mobile",
    browser: "Chrome",
    os: "Android",
    screen: "360x800",
    language: "en-NG",
    referrer: "",
    channel: "Direct",
    utm: null,
    searchQuery: "",
    pages,
    events: [],
    ...extra,
  };
}

// Known dataset: three sessions from two visitors, one bounce, one purchase.
const data: Session[] = [
  session("1", "a", 0, [["/", 5]]),
  session("2", "a", 1000, [["/", 20], ["/cart", 40]], { isNew: false }),
  session("3", "b", 2000, [["/", 30], ["/cart", 30], ["/done", 15]], {
    device: "desktop",
    events: [{ kind: "custom", name: "purchase", path: "/cart", at: 33_000, value: 250, detail: "team" }],
  }),
];
const goals: Goal[] = [
  { id: "g1", projectId: "p", name: "Purchase", kind: "event", match: "purchase", value: 0 },
  { id: "g2", projectId: "p", name: "Cart", kind: "url", match: "/cart", value: 10 },
];

describe("totals", () => {
  const result = totals(data, goals);
  it("counts visitors, sessions and pageviews", () => {
    expect(result).toMatchObject({ users: 2, newUsers: 2, sessions: 3, pageviews: 6 });
  });
  it("derives rates and averages", () => {
    expect(result.bounceRate).toBeCloseTo(1 / 3);
    expect(result.avgDuration).toBeCloseTo((5 + 60 + 75) / 3);
    expect(result.pagesPerSession).toBe(2);
  });
  it("counts one conversion per goal per session", () => {
    expect(result.conversions).toBe(3);
    expect(result.conversionRate).toBeCloseTo(2 / 3);
    // Purchase carries 250; each of the two cart hits is worth the goal value of 10.
    expect(result.revenue).toBe(270);
  });
  it("returns zeros for no sessions", () => {
    expect(totals([], goals)).toMatchObject({ sessions: 0, bounceRate: 0, avgDuration: 0, conversionRate: 0 });
  });
});

describe("bucketing", () => {
  it("finds the last start at or before a value", () => {
    expect(bucketIndex([0, 10, 20], 9)).toBe(0);
    expect(bucketIndex([0, 10, 20], 10)).toBe(1);
    expect(bucketIndex([0, 10, 20], 99)).toBe(2);
    expect(bucketIndex([10], 5)).toBe(-1);
  });
  it("splits sessions into buckets", () => {
    expect(bucketSessions(data, [0, 1500]).map((b) => b.length)).toEqual([2, 1]);
  });
  it("counts values into a histogram", () => {
    expect(histogram([1, 1, 2, 5, 9], [1, 2, 6])).toEqual([2, 2, 1]);
  });
});

describe("grouping and filtering", () => {
  it("counts a session once per distinct page", () => {
    expect(groupBy(data, "path").get("/cart")).toHaveLength(2);
    expect(groupBy(data, "device").get("mobile")).toHaveLength(2);
  });
  it("applies every filter together", () => {
    expect(data.filter((s) => matchesFilters(s, { device: "desktop", event: "purchase", plan: "team" }))).toHaveLength(1);
    expect(data.filter((s) => matchesFilters(s, { device: "mobile", path: "/done" }))).toHaveLength(0);
  });
  it("computes page statistics", () => {
    const home = pageStats(data).find((p) => p.path === "/")!;
    expect(home).toMatchObject({ views: 3, visitors: 2, entrances: 3, exits: 1 });
    expect(home.bounceRate).toBeCloseTo(1 / 3);
    expect(home.avgTime).toBeCloseTo(55 / 3);
  });
});

describe("funnelCounts", () => {
  it("reports exact drop-off across three steps", () => {
    const steps = [{ kind: "url", match: "/" }, { kind: "url", match: "/cart" }, { kind: "event", match: "purchase" }] as const;
    expect(funnelCounts(data, steps)).toEqual([3, 2, 1]);
  });
  it("requires steps to happen in order", () => {
    expect(funnelCounts(data, [{ kind: "url", match: "/done" }, { kind: "url", match: "/cart" }])).toEqual([1, 0]);
  });
});

describe("percentiles and vitals", () => {
  it("uses the nearest rank", () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80];
    expect(percentile(values, 75)).toBe(60);
    expect(percentile(values, 95)).toBe(80);
    expect(percentile([], 75)).toBeNaN();
  });
  it("splits values by threshold, with the boundaries counted as the better band", () => {
    expect(rateVitals([100, 200, 300, 500, 600], { good: 200, poor: 500 })).toEqual({ good: 0.4, needsImprovement: 0.4, poor: 0.2 });
  });
});

describe("retention", () => {
  const visit = (visitor: string, day: number, isNew: boolean) => session(`${visitor}${day}`, visitor, day * DAY, [["/", 30]], { isNew });
  const history = [visit("a", 0, true), visit("b", 0, true), visit("a", 1, false), visit("a", 7, false), visit("c", 7, true), visit("c", 14, false)];

  it("builds the weekly cohort grid", () => {
    const grid = cohorts(history, [0, 7 * DAY, 14 * DAY], 20 * DAY);
    expect(grid.map((c) => c.size)).toEqual([2, 1, 0]);
    expect(grid[0]!.weeks).toEqual([1, 0.5, 0]);
    expect(grid[1]!.weeks).toEqual([1, 1, null]);
  });
  it("measures day retention only for visitors old enough to have returned", () => {
    expect(dayRetention(history, 1, 3 * DAY)).toBeCloseTo(1 / 2);
    expect(dayRetention(history, 7, 20 * DAY)).toBeCloseTo(2 / 3);
    expect(dayRetention(history, 30, 20 * DAY)).toBeNull();
  });
});
