import { describe, expect, it } from "vitest";
import { mergeRealtime, mergeRows, toPage, toTotals, type ReportRow } from "@/data/supabase/map";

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
