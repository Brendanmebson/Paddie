import { VITAL_THRESHOLDS, VITALS, type VitalName } from "@paddie/shared";
import {
  bucketIndex,
  bucketSessions,
  cohorts,
  dayRetention,
  funnelCounts,

  groupBy,
  histogram,
  matchesFilters,
  matchesGoal,
  pageStats,
  percentile,
  rateVitals,
  totals,
  vitalValues,
} from "@/lib/aggregate";
import { bucketStarts, comparisonRange, DAY, granularityFor, HOUR, startOfDay, type CompareMode, type Range, cohortWeeks } from "@/lib/dates";
import type { BreakdownRow, CountRow, DataSource, ErrorGroup, FeedItem } from "../source";
import type { CollectionName, Collections, Goal, Project, Query, Session, SessionEvent } from "../types";
import { PROFILES, type Profile } from "./catalog";
import { defaultItems, writeKey } from "./defaults";
import { dayNumber, generateDay, HISTORY_DAYS, random } from "./generate";
import { readSaved, writeSaved } from "./store";

const LATENCY = 120;
const NOW_LOADED = Date.now();

const cache = new Map<string, Session[]>();

const respond = <T>(value: () => T): Promise<T> =>
  new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(value());
      } catch (error) {
        reject(error);
      }
    }, LATENCY);
  });

function projects(): Project[] {
  const saved = readSaved();
  const demo = PROFILES.map((p) => ({ ...p.project, createdAt: startOfDay(NOW_LOADED, p.project.timezone, -(HISTORY_DAYS - 1)) }));
  return [...demo, ...saved.projects].map((p) => ({ ...p, ...saved.patches[p.id] }));
}

function profilesFor(projectId: string): Profile[] {
  const wiped = new Set(readSaved().wiped);
  return PROFILES.filter((p) => (projectId === "all" || p.project.id === projectId) && !wiped.has(p.project.id));
}

function zone(projectId: string): string {
  return projects().find((p) => p.id === projectId)?.timezone ?? "UTC";
}

function daySessions(profile: Profile, day: number, today: number): Session[] {
  const key = `${profile.project.id}:${day}:${today}`;
  let list = cache.get(key);
  if (!list) cache.set(key, (list = generateDay(profile, day, today)));
  return list;
}

/** Sessions that started in [from, to), oldest first, before any filters. */
function sessionsIn(projectId: string, range: Range): Session[] {
  const now = Date.now();
  const out: Session[] = [];
  for (const profile of profilesFor(projectId)) {
    const tz = profile.project.timezone;
    const today = dayNumber(now, tz);
    const first = Math.max(today - HISTORY_DAYS + 1, dayNumber(range.from, tz));
    const last = Math.min(today, dayNumber(range.to - 1, tz));
    for (let day = first; day <= last; day++) {
      for (const s of daySessions(profile, day, today)) {
        if (s.start >= range.from && s.start < range.to && s.start <= now) out.push(s);
      }
    }
  }
  return projectId === "all" ? out.sort((a, b) => a.start - b.start) : out;
}

const select = (q: Query, range: Range = q) => sessionsIn(q.projectId, range).filter((s) => matchesFilters(s, q.filters));

/** The comparison window, or null if it reaches back past the retained history. */
function previousRange(q: Query, compare: CompareMode): Range | null {
  const tz = zone(q.projectId);
  const range = comparisonRange(q, compare === "year" ? "year" : "previous", tz);
  const floor = startOfDay(Date.now(), tz, -(HISTORY_DAYS - 1));
  return range.from >= floor ? range : null;
}

function items<C extends CollectionName>(collection: C, projectId: string): Collections[C][] {
  const saved = readSaved();
  const removed = new Set(saved.removed);
  const byId = new Map<string, Collections[C]>();
  for (const item of defaultItems(PROFILES, NOW_LOADED)[collection] as Collections[C][]) byId.set(item.id, item);
  for (const item of (saved.upserts[collection] ?? []) as Collections[C][]) byId.set(item.id, item);
  return [...byId.values()].filter((i) => !removed.has(i.id) && (projectId === "all" || i.projectId === projectId));
}

function goalsFor(projectId: string): Goal[] {
  return items("goals", projectId);
}

/** Goals only count sessions of their own project, which matters for the combined view. */
function totalsFor(sessions: Session[], projectId: string) {
  const goals = goalsFor(projectId);
  if (projectId !== "all") return totals(sessions, goals);
  const result = totals(sessions, []);
  let converted = 0;
  for (const [id, group] of groupByProject(sessions)) {
    const t = totals(group, goals.filter((g) => g.projectId === id));
    result.conversions += t.conversions;
    converted += t.conversionRate * t.sessions;
  }
  result.conversionRate = sessions.length ? converted / sessions.length : 0;
  // Goal values are in different currencies, so a combined figure would be meaningless.
  result.revenue = Number.NaN;
  return result;
}

function groupByProject(sessions: Session[]) {
  const map = new Map<string, Session[]>();
  for (const s of sessions) (map.get(s.projectId) ?? map.set(s.projectId, []).get(s.projectId)!).push(s);
  return map;
}

function timeAxis(q: Query) {
  const granularity = granularityFor(q);
  return { granularity, starts: bucketStarts(q, granularity, zone(q.projectId)) };
}

function eventRows(sessions: Session[], predicate: (e: SessionEvent) => boolean, label: (e: SessionEvent) => [string, string]): CountRow[] {
  const map = new Map<string, { name: string; detail: string; count: number; sessions: Set<string> }>();
  for (const s of sessions) {
    for (const e of s.events) {
      if (!predicate(e)) continue;
      const [name, detail] = label(e);
      const key = `${name}\u0000${detail}`;
      let row = map.get(key);
      if (!row) map.set(key, (row = { name, detail, count: 0, sessions: new Set() }));
      row.count += 1;
      row.sessions.add(s.id);
    }
  }
  return [...map.values()].map((r) => ({ ...r, sessions: r.sessions.size })).sort((a, b) => b.count - a.count);
}

const activeSince = (s: Session, cutoff: number) => s.start + s.duration * 1000 >= cutoff;

function recentSessions(projectId: string, minutes: number): Session[] {
  const now = Date.now();
  // Sessions can start before the window and still be active inside it.
  return sessionsIn(projectId, { from: now - (minutes + 45) * 60_000, to: now + 1 }).filter((s) =>
    activeSince(s, now - minutes * 60_000),
  );
}

const DURATION_EDGES: [number, string][] = [
  [0, "Under 10s"],
  [10, "10 to 30s"],
  [30, "30s to 1m"],
  [60, "1 to 3m"],
  [180, "3 to 10m"],
  [600, "10m or more"],
];

export const seedSource: DataSource = {
  listProjects: () => respond(projects),

  createProject: (input) =>
    respond(() => {
      const base = input.domain.replace(/[^a-z0-9]+/g, "-");
      const id = `${base}-${Date.now().toString(36)}`;
      const project: Project = { ...input, id, plan: "free", retentionDays: 395, createdAt: Date.now() };
      writeSaved((saved) => {
        saved.projects.push(project);
        saved.upserts.keys = [...(saved.upserts.keys ?? []), { id: `${id}-k1`, projectId: id, key: writeKey(`${id}:1`), createdAt: Date.now(), revokedAt: null } as Collections["keys"]];
        saved.upserts.members = [...(saved.upserts.members ?? []), { id: `${id}-m1`, projectId: id, email: "owner@example.com", role: "owner" } as Collections["members"]];
        saved.upserts.privacy = [...(saved.upserts.privacy ?? []), { id: `${id}-p`, projectId: id, respectDnt: true, consentMode: false, returningUsers: false } as Collections["privacy"]];
      });
      return project;
    }),

  updateProject: (id, patch) => respond(() => writeSaved((s) => void (s.patches[id] = { ...s.patches[id], ...patch }))),

  deleteProjectData: (id) =>
    respond(() => {
      writeSaved((s) => void s.wiped.push(id));
      cache.clear();
    }),

  // The ingest function does not exist yet, so no event can arrive for a new project.
  verifyInstallation: (id) => respond(() => ({ received: profilesFor(id).length > 0 })),

  liveVisitors: () =>
    respond(() => {
      const out: Record<string, number> = {};
      for (const p of projects()) out[p.id] = new Set(recentSessions(p.id, 5).map((s) => s.visitorId)).size;
      return out;
    }),

  summary: (q, compare) =>
    respond(() => {
      const { starts, granularity } = timeAxis(q);
      const current = select(q);
      const prev = previousRange(q, compare);
      const before = prev ? select(q, prev) : null;
      let previousSeries = null;
      if (prev && before) {
        const prevStarts = bucketStarts(prev, granularity, zone(q.projectId));
        const buckets = bucketSessions(before, prevStarts);
        previousSeries = starts.map((_, i) => totalsFor(buckets[i] ?? [], q.projectId));
      }
      return {
        granularity,
        starts,
        totals: totalsFor(current, q.projectId),
        series: bucketSessions(current, starts).map((b) => totalsFor(b, q.projectId)),
        previousTotals: before ? totalsFor(before, q.projectId) : null,
        previousSeries,
      };
    }),

  breakdown: (q, dimension, compare) =>
    respond(() => {
      const current = select(q);
      const prev = compare === "off" ? null : previousRange(q, compare);
      if (dimension === "date") {
        const { starts } = timeAxis(q);
        return bucketSessions(current, starts).map((b, i): BreakdownRow => ({ key: String(starts[i]), totals: totalsFor(b, q.projectId), previous: null }));
      }
      const before = prev ? groupBy(select(q, prev), dimension) : null;
      return [...groupBy(current, dimension)]
        .map(([key, group]): BreakdownRow => ({
          key,
          totals: totalsFor(group, q.projectId),
          previous: before ? totalsFor(before.get(key) ?? [], q.projectId) : null,
        }))
        .sort((a, b) => b.totals.sessions - a.totals.sessions);
    }),

  pages: (q) => respond(() => pageStats(select(q)).filter((p) => !q.filters.path || p.path === q.filters.path)),

  events: (q) =>
    respond(() => {
      const { starts, granularity } = timeAxis(q);
      const map = new Map<string, { name: string; kind: string; count: number; users: Set<string>; series: number[] }>();
      for (const s of select(q)) {
        for (const e of s.events) {
          const name = e.kind === "click" || e.kind === "error" ? e.kind : e.name;
          let row = map.get(name);
          if (!row) map.set(name, (row = { name, kind: e.kind, count: 0, users: new Set(), series: starts.map(() => 0) }));
          row.count += 1;
          row.users.add(s.visitorId);
          const i = bucketIndex(starts, e.at);
          if (i >= 0) row.series[i] = (row.series[i] as number) + 1;
        }
      }
      return { starts, granularity, rows: [...map.values()].map((r) => ({ ...r, users: r.users.size })).sort((a, b) => b.count - a.count) };
    }),

  clicks: (q) => respond(() => eventRows(select(q), (e) => e.kind === "click", (e) => [e.name, e.path])),

  clickMap: (q, path) =>
    respond(() => {
      const out: { x: number; y: number; name: string }[] = [];
      for (const s of select(q)) {
        for (const e of s.events) {
          if (e.kind === "click" && e.path === path && e.x !== undefined && e.y !== undefined) out.push({ x: e.x, y: e.y, name: e.name });
        }
      }
      // A plot cannot show more points than this legibly.
      const step = Math.ceil(out.length / 1500) || 1;
      return out.filter((_, i) => i % step === 0);
    }),

  scrollDepth: (q, path) =>
    respond(() => {
      const depths: number[] = [];
      for (const s of select(q)) for (const p of s.pages) if (!path || p.path === path) depths.push(p.scroll);
      return [25, 50, 75, 100].map((depth) => ({ depth, share: depths.length ? depths.filter((d) => d >= depth).length / depths.length : 0 }));
    }),

  links: (q, kind) => respond(() => eventRows(select(q), (e) => e.kind === kind, (e) => [e.detail ?? "", kind === "search" ? "" : e.path])),

  pathGraph: (q, path) =>
    respond(() => {
      const before = new Map<string, number>();
      const after = new Map<string, number>();
      const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
      for (const s of select(q)) {
        s.pages.forEach((p, i) => {
          if (p.path !== path) return;
          bump(before, s.pages[i - 1]?.path ?? "Entrance");
          bump(after, s.pages[i + 1]?.path ?? "Exit");
        });
      }
      const top = (m: Map<string, number>) => {
        const sorted = [...m].sort((a, b) => b[1] - a[1]);
        const rest = sorted.slice(5).reduce((sum, [, v]) => sum + v, 0);
        return rest ? [...sorted.slice(0, 5), ["Other pages", rest] as [string, number]] : sorted;
      };
      // Sankey nodes must be unique, so the two sides carry a suffix that labels strip off.
      const links = [
        ...top(before).map(([name, value]) => ({ source: `${name}\u0001prev`, target: path, value })),
        ...top(after).map(([name, value]) => ({ source: path, target: `${name}\u0001next`, value })),
      ];
      const names = new Set(links.flatMap((l) => [l.source, l.target]));
      return { nodes: [...names].map((name) => ({ name })), links };
    }),

  goals: (q, compare) =>
    respond(() => {
      const { starts, granularity } = timeAxis(q);
      const current = select(q);
      const prev = previousRange(q, compare);
      const before = prev ? select(q, prev) : null;
      const results = goalsFor(q.projectId).map((goal) => {
        const own = (list: Session[]) => list.filter((s) => s.projectId === goal.projectId);
        const mine = own(current);
        const t = totals(mine, [goal]);
        return {
          goal,
          conversions: t.conversions,
          rate: t.conversionRate,
          value: t.revenue,
          previousRate: before ? totals(own(before), [goal]).conversionRate : null,
          series: bucketSessions(mine, starts).map((b) => b.filter((s) => matchesGoal(s, goal)).length),
        };
      });
      return { starts, granularity, results };
    }),

  funnel: (q, steps) => respond(() => funnelCounts(select(q), steps)),

  forms: (q) =>
    respond(() => {
      const map = new Map<string, { form: string; success: number; failure: number }>();
      for (const s of select(q)) {
        for (const e of s.events) {
          if (e.kind !== "form_submit") continue;
          let row = map.get(e.name);
          if (!row) map.set(e.name, (row = { form: e.name, success: 0, failure: 0 }));
          if (e.ok) row.success += 1;
          else row.failure += 1;
        }
      }
      return [...map.values()].sort((a, b) => b.success + b.failure - (a.success + a.failure));
    }),

  audience: (q) =>
    respond(() => {
      const current = select(q);
      const durations = histogram(current.map((s) => s.duration), DURATION_EDGES.map(([edge]) => edge));
      const perVisitor = new Map<string, number>();
      const cameBack = new Set<string>();
      for (const s of current) {
        perVisitor.set(s.visitorId, (perVisitor.get(s.visitorId) ?? 0) + 1);
        if (!s.isNew) cameBack.add(s.visitorId);
      }
      const visits = histogram([...perVisitor.values()], [1, 2, 3, 4, 6]);
      return {
        durationBuckets: DURATION_EDGES.map(([, label], i) => ({ label, sessions: durations[i] ?? 0 })),
        frequency: ["1 session", "2 sessions", "3 sessions", "4 to 5", "6 or more"].map((label, i) => ({ label, visitors: visits[i] ?? 0 })),
        firstTimeOnly: perVisitor.size - cameBack.size,
        returningVisitors: cameBack.size,
      };
    }),

  // Cohorts always look at the last eight weeks, whatever range is selected.
  retention: (q) =>
    respond(() => {
      const now = Date.now();
      const tz = zone(q.projectId);
      const weeks = cohortWeeks(now, tz);
      const sessions = select(q, { from: weeks[0] as number, to: now });
      return {
        cohorts: cohorts(sessions, weeks, now),
        day1: dayRetention(sessions, 1, now),
        day7: dayRetention(sessions, 7, now),
        day30: dayRetention(sessions, 30, now),
      };
    }),

  journeys: (q) => respond(() => select(q).filter((s) => s.pages.length > 1).slice(-60).reverse()),

  realtime: (projectId) =>
    respond(() => {
      const now = Date.now();
      const recent = recentSessions(projectId, 30);
      const from = Math.floor(now / 60_000) * 60_000 - 29 * 60_000;
      const perMinute = Array.from({ length: 30 }, (_, i) => ({ at: from + i * 60_000, pageviews: 0 }));
      const pages = new Map<string, { views: number; visitors: Set<string> }>();
      const events = new Map<string, number>();
      const countries = new Map<string, Set<string>>();
      const feed: FeedItem[] = [];
      for (const s of recent) {
        (countries.get(s.country) ?? countries.set(s.country, new Set()).get(s.country)!).add(s.visitorId);
        const where = { country: s.country, device: s.device };
        s.pages.forEach((p, i) => {
          if (p.at < from || p.at > now) return;
          const slot = perMinute[Math.floor((p.at - from) / 60_000)];
          if (slot) slot.pageviews += 1;
          let row = pages.get(p.path);
          if (!row) pages.set(p.path, (row = { views: 0, visitors: new Set() }));
          row.views += 1;
          row.visitors.add(s.visitorId);
          feed.push({ id: `${s.id}-p${i}`, at: p.at, type: "pageview", name: "Pageview", path: p.path, ...where });
        });
        s.events.forEach((e, i) => {
          if (e.at < from || e.at > now) return;
          const name = e.kind === "click" ? `click: ${e.name}` : e.kind === "error" ? "error" : e.name;
          events.set(name, (events.get(name) ?? 0) + 1);
          feed.push({ id: `${s.id}-e${i}`, at: e.at, type: e.kind, name, path: e.path, ...where });
        });
      }
      return {
        activeNow: new Set(recent.filter((s) => activeSince(s, now - 5 * 60_000)).map((s) => s.visitorId)).size,
        perMinute,
        pages: [...pages].map(([path, r]) => ({ path, views: r.views, visitors: r.visitors.size })).sort((a, b) => b.views - a.views),
        events: [...events].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
        countries: [...countries].map(([name, set]) => ({ name, visitors: set.size })).sort((a, b) => b.visitors - a.visitors),
        feed: feed.sort((a, b) => b.at - a.at).slice(0, 40),
      };
    }),

  vitals: (q, compare) =>
    respond(() => {
      const { starts, granularity } = timeAxis(q);
      const current = select(q);
      const prev = previousRange(q, compare);
      const before = prev ? select(q, prev) : null;
      const buckets = bucketSessions(current, starts);
      const vitals = VITALS.map((name) => {
        const values = vitalValues(current, name);
        return {
          name,
          p75: percentile(values, 75),
          p95: percentile(values, 95),
          previousP75: before ? percentile(vitalValues(before, name), 75) : null,
          distribution: rateVitals(values, VITAL_THRESHOLDS[name]),
          series: buckets.map((b) => percentile(vitalValues(b, name), 75)),
        };
      });
      return { starts, granularity, vitals };
    }),

  slowPages: (q, vital: VitalName) =>
    respond(() => {
      const byPath = new Map<string, number[]>();
      for (const s of select(q)) for (const p of s.pages) (byPath.get(p.path) ?? byPath.set(p.path, []).get(p.path)!).push(p.vitals[vital]);
      return [...byPath]
        .map(([path, values]) => ({ path, samples: values.length, p75: percentile(values, 75), p95: percentile(values, 95) }))
        .sort((a, b) => b.p75 - a.p75);
    }),

  errors: (q) =>
    respond(() => {
      const { starts, granularity } = timeAxis(q);
      const groups = new Map<string, ErrorGroup & { ids: Set<string> }>();
      for (const s of select(q)) {
        for (const e of s.events) {
          if (e.kind !== "error") continue;
          const id = `${e.name}|${e.detail}`;
          let g = groups.get(id);
          if (!g) groups.set(id, (g = { id, message: e.name, source: e.detail ?? "", count: 0, sessions: 0, firstSeen: e.at, lastSeen: e.at, series: starts.map(() => 0), ids: new Set() }));
          g.count += 1;
          g.ids.add(s.id);
          g.firstSeen = Math.min(g.firstSeen, e.at);
          g.lastSeen = Math.max(g.lastSeen, e.at);
          const i = bucketIndex(starts, e.at);
          if (i >= 0) g.series[i] = (g.series[i] as number) + 1;
        }
      }
      return { starts, granularity, groups: [...groups.values()].map(({ ids, ...g }) => ({ ...g, sessions: ids.size })).sort((a, b) => b.count - a.count) };
    }),

  searchIndex: (projectId) =>
    respond(() => {
      const found = profilesFor(projectId);
      return {
        paths: [...new Set(found.flatMap((p) => p.pages.map((page) => page.path)))],
        events: [...new Set(found.flatMap((p) => p.journey.flatMap((s) => ("event" in s ? [s.event] : []))))],
      };
    }),

  filterOptions: (q) =>
    respond(() => {
      const sessions = sessionsIn(q.projectId, q);
      const unique = (values: (string | undefined)[]) => [...new Set(values.filter((v): v is string => Boolean(v)))].sort();
      return {
        country: unique(sessions.map((s) => s.country)),
        device: unique(sessions.map((s) => s.device)),
        browser: unique(sessions.map((s) => s.browser)),
        channel: unique(sessions.map((s) => s.channel)),
        campaign: unique(sessions.map((s) => s.utm?.campaign)),
        path: unique(sessions.flatMap((s) => s.pages.map((p) => p.path))),
        event: unique(sessions.flatMap((s) => s.events.map((e) => e.name)).filter((n) => !n.includes(" "))),
        plan: unique(sessions.flatMap((s) => s.events.filter((e) => e.kind === "custom").map((e) => e.detail))),
      };
    }),

  admin: () =>
    respond(() => {
      const now = Date.now();
      const hours = Array.from({ length: 24 }, (_, i) => Math.floor(now / HOUR) * HOUR - (23 - i) * HOUR);
      const errors: { at: number; projectId: string; reason: string }[] = [];
      const reasons = ["Origin not in allowed list", "Payload failed schema check", "Rate limit exceeded", "Timestamp older than 24 hours"];
      const rows = projects().map((project) => {
        const series = hours.map(() => 0);
        let lastEventAt: number | null = null;
        for (const s of sessionsIn(project.id, { from: now - DAY, to: now + 1 })) {
          for (const at of [...s.pages.map((p) => p.at), ...s.events.map((e) => e.at)]) {
            if (at > now) continue;
            const i = bucketIndex(hours, at);
            if (i >= 0) series[i] = (series[i] as number) + 1;
            lastEventAt = Math.max(lastEventAt ?? 0, at);
          }
        }
        const events24h = series.reduce((a, b) => a + b, 0);
        const r = random(`admin:${project.id}:${Math.floor(now / DAY)}`);
        const rejected24h = events24h ? Math.round(events24h * 0.004 * r() * 2) : 0;
        for (let i = 0; i < Math.min(rejected24h, 4); i++) {
          errors.push({ at: now - Math.floor(r() * DAY), projectId: project.id, reason: reasons[Math.floor(r() * reasons.length)] as string });
        }
        return { projectId: project.id, name: project.name, events24h, series, lastEventAt, rejected24h };
      });
      return { hours, projects: rows, errors: errors.sort((a, b) => b.at - a.at) };
    }),

  exportData: (projectId) =>
    respond(() => {
      const now = Date.now();
      const sessions = sessionsIn(projectId, { from: now - 30 * DAY, to: now + 1 });
      return {
        header: ["session_id", "started_at", "duration_s", "entry_path", "exit_path", "country", "device", "browser", "os", "channel", "referrer", "utm_campaign", "pageviews"],
        rows: sessions.map((s) => [s.id, new Date(s.start).toISOString(), s.duration, s.pages[0]?.path, s.pages.at(-1)?.path, s.country, s.device, s.browser, s.os, s.channel, s.referrer, s.utm?.campaign, s.pages.length]),
      };
    }),

  // Nothing is ever sent from the demo.
  deliveries: () => respond(() => []),
  // The demo has no accounts, uploads or recordings.
  members: () => respond(() => []),
  invitations: () => respond(() => []),
  invite: () => Promise.reject(new Error("Invitations work with real data.")),
  cancelInvitation: () => respond(() => undefined),
  setRole: () => respond(() => undefined),
  removeMember: () => respond(() => undefined),
  shareToken: () => respond(() => null),
  share: () => Promise.reject(new Error("Public pages work with real data.")),
  unshare: () => respond(() => undefined),
  adReport: () => respond(() => []),
  importAdSpend: () => Promise.reject(new Error("Imports work with real data.")),
  clearAdSpend: () => respond(() => undefined),
  replays: () => respond(() => []),
  replayEvents: () => respond(() => []),
  deleteReplay: () => respond(() => undefined),
  // There is nothing to monitor or connect to in the demo.
  uptime: () => respond(() => ({ starts: [], granularity: "day" as const, monitors: [] })),
  deployments: () => respond(() => []),
  incidents: () => respond(() => []),
  serviceReadings: () => respond(() => []),
  connect: () => Promise.reject(new Error("Connections work with real data.")),
  list: (collection, projectId) => respond(() => items(collection, projectId)),

  save: (collection, item) =>
    respond(() =>
      writeSaved((saved) => {
        const rest = (saved.upserts[collection] ?? []).filter((i) => i.id !== item.id);
        saved.upserts[collection] = [...rest, item];
        saved.removed = saved.removed.filter((id) => id !== item.id);
      }),
    ),

  remove: (_collection, id) => respond(() => writeSaved((s) => void s.removed.push(id))),
};
