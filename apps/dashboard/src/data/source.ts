import type { VitalName } from "@paddie/shared";
import type { Cell } from "@/lib/csv";
import type { CompareMode, Granularity } from "@/lib/dates";
import type { CohortRow, PageStats, Totals } from "@/lib/aggregate";
import type {
  AdResult,
  AdSpend,
  CollectionName,
  Collections,
  Invitation,
  Member,
  Replay,
  ReplayEvent,
  Delivery,
  Deployment,
  Incident,
  NewConnection,
  ServiceReading,
  DimensionId,
  Funnel,
  Goal,
  NewProject,
  Pageview,
  Project,
  Query,
  Session,
  SessionEvent,
} from "./types";

export type Summary = {
  granularity: Granularity;
  starts: number[];
  totals: Totals;
  series: Totals[];
  /** Null when comparison is impossible, for example before the first retained day. */
  previousTotals: Totals | null;
  previousSeries: Totals[] | null;
};

export type BreakdownRow = { key: string; totals: Totals; previous: Totals | null };

export type EventRow = { name: string; kind: string; count: number; users: number; series: number[] };
export type CountRow = { name: string; detail: string; count: number; sessions: number };
export type ClickPoint = { x: number; y: number; name: string; /** Height of the page the click was made on. */ pageHeight?: number };
export type PathGraph = { nodes: { name: string }[]; links: { source: string; target: string; value: number }[] };
export type GoalResult = { goal: Goal; conversions: number; rate: number; value: number; previousRate: number | null; series: number[] };
export type FormRow = { form: string; success: number; failure: number };
export type ErrorGroup = {
  id: string;
  message: string;
  source: string;
  count: number;
  sessions: number;
  firstSeen: number;
  lastSeen: number;
  series: number[];
  /** The latest stack trace, shortened. */
  stack?: string;
};
export type VitalResult = {
  name: VitalName;
  p75: number;
  p95: number;
  previousP75: number | null;
  distribution: { good: number; needsImprovement: number; poor: number };
  series: number[];
};
export type SlowPage = { path: string; samples: number; p75: number; p95: number };
export type Audience = {
  durationBuckets: { label: string; sessions: number }[];
  frequency: { label: string; visitors: number }[];
  returningVisitors: number;
  firstTimeOnly: number;
  /** False when the site does not recognise returning visitors, so every session counts as new. */
  identified?: boolean;
};
export type Retention = { cohorts: CohortRow[]; day1: number | null; day7: number | null; day30: number | null; identified?: boolean };
/** One session, page by page. */
export type Journey = Pick<Session, "id" | "visitorId" | "isNew" | "start" | "duration" | "country" | "device" | "channel"> & {
  pages: Pick<Pageview, "path" | "at" | "seconds">[];
  events: Pick<SessionEvent, "kind" | "name" | "at">[];
};
export type FeedItem = { id: string; at: number; type: string; name: string; path: string; country: string; device: string };
export type Realtime = {
  activeNow: number;
  perMinute: { at: number; pageviews: number }[];
  pages: { path: string; visitors: number; views: number }[];
  events: { name: string; count: number }[];
  countries: { name: string; visitors: number }[];
  feed: FeedItem[];
};
export type SearchIndex = { paths: string[]; events: string[] };
export type FilterOptions = Record<"country" | "device" | "browser" | "channel" | "campaign" | "path" | "event" | "plan", string[]>;
export type ProjectHealth = {
  projectId: string;
  name: string;
  events24h: number;
  series: number[];
  lastEventAt: number | null;
  rejected24h: number;
};
/** One monitored address over the chosen range. `series` is the average response time per bucket. */
export type MonitorStats = {
  id: string;
  checks: number;
  upChecks: number;
  averageMs: number | null;
  p95Ms: number | null;
  lastAt: number | null;
  lastUp: boolean | null;
  lastStatus: number | null;
  lastError: string | null;
  down: boolean;
  series: number[];
};
export type Admin = { hours: number[]; projects: ProjectHealth[]; errors: { at: number; projectId: string; reason: string }[] };
export type ExportData = { header: string[]; rows: Cell[][] };

/**
 * The only route the interface uses to reach data. Replacing the seed implementation with a
 * Supabase one means writing another object of this type and exporting it from `./index`.
 */
export type DataSource = {
  listProjects(): Promise<Project[]>;
  createProject(input: NewProject): Promise<Project>;
  updateProject(id: string, patch: Partial<Project>): Promise<void>;
  deleteProjectData(id: string): Promise<void>;
  verifyInstallation(id: string): Promise<{ received: boolean }>;
  liveVisitors(): Promise<Record<string, number>>;

  summary(query: Query, compare: CompareMode): Promise<Summary>;
  breakdown(query: Query, dimension: DimensionId, compare: CompareMode): Promise<BreakdownRow[]>;
  pages(query: Query): Promise<PageStats[]>;
  events(query: Query): Promise<{ starts: number[]; granularity: Granularity; rows: EventRow[] }>;
  clicks(query: Query): Promise<CountRow[]>;
  clickMap(query: Query, path: string): Promise<ClickPoint[]>;
  scrollDepth(query: Query, path?: string): Promise<{ depth: number; share: number }[]>;
  links(query: Query, kind: "outbound" | "download" | "search"): Promise<CountRow[]>;
  pathGraph(query: Query, path: string): Promise<PathGraph>;
  goals(query: Query, compare: CompareMode): Promise<{ starts: number[]; granularity: Granularity; results: GoalResult[] }>;
  funnel(query: Query, steps: Funnel["steps"]): Promise<number[]>;
  forms(query: Query): Promise<FormRow[]>;
  audience(query: Query): Promise<Audience>;
  retention(query: Query): Promise<Retention>;
  journeys(query: Query): Promise<Journey[]>;
  realtime(projectId: string): Promise<Realtime>;
  vitals(query: Query, compare: CompareMode): Promise<{ starts: number[]; granularity: Granularity; vitals: VitalResult[] }>;
  slowPages(query: Query, vital: VitalName): Promise<SlowPage[]>;
  /** `sessions` is how many met any error, when the source knows it: groups can share a session. */
  errors(query: Query): Promise<{ starts: number[]; granularity: Granularity; groups: ErrorGroup[]; sessions?: number }>;
  searchIndex(projectId: string): Promise<SearchIndex>;
  filterOptions(query: Query): Promise<FilterOptions>;
  admin(): Promise<Admin>;
  exportData(projectId: string): Promise<ExportData>;

  /** The latest alerts and scheduled reports that were due, newest first. */
  deliveries(projectId: string): Promise<Delivery[]>;

  uptime(query: Query): Promise<{ starts: number[]; granularity: Granularity; monitors: MonitorStats[] }>;
  deployments(projectId: string): Promise<Deployment[]>;
  incidents(projectId: string): Promise<Incident[]>;
  serviceReadings(projectId: string): Promise<ServiceReading[]>;
  /** Stores the token or webhook secret where it can be used and never read back. Returns the new id. */
  connect(input: NewConnection): Promise<string>;

  members(projectId: string): Promise<Member[]>;
  invitations(projectId: string): Promise<Invitation[]>;
  /** Returns the secret part of the link to give the person. It cannot be read again. */
  invite(projectId: string, email: string, role: "editor" | "viewer"): Promise<string>;
  cancelInvitation(id: string): Promise<void>;
  setRole(projectId: string, userId: string, role: "editor" | "viewer"): Promise<void>;
  removeMember(projectId: string, userId: string): Promise<void>;
  /** The token of the project's public page, or null when it has none. */
  shareToken(projectId: string): Promise<string | null>;
  share(projectId: string): Promise<string>;
  unshare(projectId: string): Promise<void>;

  adReport(query: Query): Promise<AdResult[]>;
  importAdSpend(projectId: string, rows: AdSpend[]): Promise<void>;
  clearAdSpend(projectId: string): Promise<void>;

  replays(projectId: string): Promise<Replay[]>;
  replayEvents(id: string): Promise<ReplayEvent[]>;
  deleteReplay(id: string): Promise<void>;

  list<C extends CollectionName>(collection: C, projectId: string): Promise<Collections[C][]>;
  save<C extends CollectionName>(collection: C, item: Collections[C]): Promise<void>;
  remove(collection: CollectionName, id: string): Promise<void>;
};
