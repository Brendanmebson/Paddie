import type { DeviceType, Plan, Role, VitalName } from "@paddie/shared";

export type Project = {
  id: string;
  name: string;
  domain: string;
  allowedOrigins: string[];
  timezone: string;
  currency: string;
  plan: Plan;
  retentionDays: number;
  createdAt: number;
  /** Session replay is switched on. */
  replay?: boolean;
};

export type NewProject = Pick<Project, "name" | "domain" | "timezone" | "currency" | "allowedOrigins">;

export type Channel = "Direct" | "Organic search" | "Referral" | "Social" | "Email" | "Paid" | "Unassigned";

export type Utm = { source: string; medium: string; campaign: string; term: string; content: string };

export type Pageview = {
  path: string;
  at: number;
  seconds: number;
  scroll: 0 | 25 | 50 | 75 | 100;
  vitals: Record<VitalName, number>;
};

export type SessionEventKind = "click" | "outbound" | "download" | "form_submit" | "error" | "custom" | "search";

export type SessionEvent = {
  kind: SessionEventKind;
  name: string;
  path: string;
  at: number;
  /** Monetary value in the project currency. */
  value?: number;
  ok?: boolean;
  /** Source location for errors, destination for outbound links, plan for custom events. */
  detail?: string;
  x?: number;
  y?: number;
};

export type Session = {
  id: string;
  projectId: string;
  visitorId: string;
  isNew: boolean;
  start: number;
  duration: number;
  country: string;
  region: string;
  city: string;
  device: DeviceType;
  browser: string;
  os: string;
  screen: string;
  language: string;
  referrer: string;
  channel: Channel;
  utm: Utm | null;
  searchQuery: string;
  pages: Pageview[];
  events: SessionEvent[];
};

export type Filters = Partial<
  Record<"country" | "device" | "browser" | "channel" | "campaign" | "path" | "event" | "plan", string>
>;

export type Query = { projectId: string; from: number; to: number; filters: Filters };

export type Goal = { id: string; projectId: string; name: string; kind: "url" | "event"; match: string; value: number };
export type Funnel = { id: string; projectId: string; name: string; steps: Pick<Goal, "name" | "kind" | "match">[] };
export type Annotation = { id: string; projectId: string; date: string; text: string; tag: "deploy" | "campaign" | "incident" };
export type Alert = {
  id: string;
  projectId: string;
  metric: AlertMetric;
  comparator: "above" | "below";
  threshold: number;
  channel: Channels;
  target: string;
  enabled: boolean;
  /** The window the figure is measured over, up to now. A day when not set. */
  period?: "hour" | "day";
};
export type Channels = "email" | "webhook";
/** Alerts for something that happens, rather than a figure crossing a line. */
export type EventMetric = "deployFailed" | "monitorDown";
export type AlertMetric = MetricId | EventMetric;
export type Schedule = { every: "day" | "week" | "month"; hour: number; channel: Channels; target: string };
export type ReportConfig = {
  dimension: DimensionId;
  metrics: MetricId[];
  chart: "bar" | "line" | "table";
  filters: Filters;
};
export type SavedReport = { id: string; projectId: string; name: string; createdAt: number; config: ReportConfig; schedule?: Schedule };
/** One alert or report that was due, and how its delivery went. */
export type Delivery = {
  id: string;
  projectId: string;
  kind: "alert" | "report" | "deploy" | "uptime";
  channel: Channels;
  at: number;
  sent: boolean;
  /** Why the last attempt failed. */
  error: string | null;
  payload: {
    metric?: MetricId; comparator?: "above" | "below"; threshold?: number; value?: number; period?: "hour" | "day"; report?: string;
    environment?: string; branch?: string; commit?: string; url?: string; state?: "down" | "recovered"; error?: string; minutes?: number;
  };
};
export type WidgetKind = "metric" | "trend" | "pages" | "sources" | "goals";
export type Widget = { id: string; kind: WidgetKind; metric: MetricId; width: 1 | 2 };
export type Dashboard = { id: string; projectId: string; name: string; isDefault: boolean; layout: Widget[] };
export type Segment = { id: string; projectId: string; name: string; filters: Filters };
export type Member = { id: string; projectId: string; email: string; role: Role; /** The signed-in account. */ self?: boolean };
export type Invitation = { id: string; email: string; role: Role; expiresAt: number };
export type AdPlatform = "google" | "meta" | "other";
/** One campaign's spend on one day, as uploaded. */
export type AdSpend = { date: string; platform: AdPlatform; campaign: string; spend: number; clicks: number; impressions: number };
export type AdResult = Omit<AdSpend, "date"> & { sessions: number; converted: number };
export type Replay = {
  id: string;
  startedAt: number;
  lastAt: number;
  bytes: number;
  country: string | null;
  device: string | null;
  browser: string | null;
  entryPath: string | null;
};
/** One recorded event, in rrweb's format. */
export type ReplayEvent = { type: number; timestamp: number; data: unknown };
export type WriteKey = { id: string; projectId: string; key: string; createdAt: number; revokedAt: number | null };
export type PrivacySettings = { id: string; projectId: string; respectDnt: boolean; consentMode: boolean; returningUsers: boolean };

export type Provider = "github" | "vercel" | "netlify" | "supabase";
export type Connection = {
  id: string;
  projectId: string;
  provider: Provider;
  name: string;
  /** The project ref, for Supabase. */
  externalId: string | null;
  status: "waiting" | "ok" | "error";
  error: string | null;
  lastSyncedAt: number | null;
};
export type NewConnection = { id: string; projectId: string; provider: Provider; name: string; externalId: string; secret: string };
export type Monitor = {
  id: string;
  projectId: string;
  url: string;
  method: "GET" | "HEAD";
  expectedStatus: number;
  intervalSeconds: number;
  timeoutMs: number;
  enabled: boolean;
};
export type Deployment = {
  id: string;
  status: "building" | "succeeded" | "failed" | "cancelled";
  environment: string | null;
  commit: string | null;
  branch: string | null;
  url: string | null;
  at: number;
};
export type Incident = { id: string; monitorId: string; startedAt: number; endedAt: number | null; error: string | null };
export type ServiceReading = { connectionId: string; metric: string; value: number; unit: "bytes" | "count" | "health"; at: number };

export type Collections = {
  monitors: Monitor;
  connections: Connection;
  goals: Goal;
  funnels: Funnel;
  annotations: Annotation;
  alerts: Alert;
  reports: SavedReport;
  dashboards: Dashboard;
  segments: Segment;
  members: Member;
  keys: WriteKey;
  privacy: PrivacySettings;
};
export type CollectionName = keyof Collections;

export type MetricId =
  | "users"
  | "sessions"
  | "pageviews"
  | "bounceRate"
  | "avgDuration"
  | "pagesPerSession"
  | "conversions"
  | "conversionRate"
  | "revenue"
  | "newUsers";

export type DimensionId =
  | "date"
  | "path"
  | "entry"
  | "exit"
  | "channel"
  | "referrer"
  | "search"
  | "source"
  | "medium"
  | "campaign"
  | "term"
  | "content"
  | "country"
  | "region"
  | "city"
  | "device"
  | "browser"
  | "os"
  | "screen"
  | "language";
