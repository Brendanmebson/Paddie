import type { MetricId, AlertMetric, EventMetric } from "@/data/types";

export type ValueKind = "count" | "percent" | "duration" | "money" | "decimal" | "ms" | "cls";

const exactFormatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** 940 -> "940", 12432 -> "12.4k", 3_100_000 -> "3.1M". */
export function abbreviate(value: number): string {
  if (!Number.isFinite(value)) return "-";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const units: [number, string][] = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ];
  for (const [size, suffix] of units) {
    // Promote at 999.95k so rounding never prints "1000k".
    if (abs >= size * 0.99995) return `${sign}${trim(abs / size)}${suffix}`;
  }
  return `${sign}${trim(abs)}`;
}

function trim(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "");
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "-";
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${String(total % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** `value` is a ratio: 0.423 -> "42.3%". */
export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "-";
  return `${trim(value * 100)}%`;
}

export function formatValue(value: number, kind: ValueKind, currency = "USD"): string {
  if (!Number.isFinite(value)) return "-";
  switch (kind) {
    case "percent":
      return formatPercent(value);
    case "duration":
      return formatDuration(value);
    case "money":
      return `${currencySymbol(currency)}${abbreviate(value)}`;
    case "decimal":
      return value.toFixed(2);
    case "ms":
      return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${Math.round(value)}ms`;
    case "cls":
      return value.toFixed(3);
    case "count":
      return abbreviate(value);
  }
}

/** Unabbreviated text for tooltips and accessible names. */
export function formatExact(value: number, kind: ValueKind, currency = "USD"): string {
  if (!Number.isFinite(value)) return "No data";
  if (kind === "money") return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
  if (kind === "percent") return `${(value * 100).toFixed(2)}%`;
  if (kind === "duration") return `${exactFormatter.format(value)} seconds`;
  if (kind === "ms") return `${exactFormatter.format(Math.round(value))} ms`;
  if (kind === "cls") return value.toFixed(4);
  return exactFormatter.format(value);
}

export function currencySymbol(currency: string): string {
  const part = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
    .formatToParts(0)
    .find((p) => p.type === "currency");
  return part?.value ?? currency;
}

/** Relative change as a ratio, or null when there is no baseline to compare against. */
export function change(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined || !Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / previous;
}

export function formatChange(ratio: number | null): string {
  if (ratio === null) return "No prior data";
  const percent = ratio * 100;
  const digits = Math.abs(percent) >= 100 ? 0 : 1;
  return `${percent > 0 ? "+" : ""}${percent.toFixed(digits)}%`;
}

export const METRICS: Record<MetricId, { label: string; kind: ValueKind; higherIsBetter: boolean }> = {
  users: { label: "Visitors", kind: "count", higherIsBetter: true },
  sessions: { label: "Sessions", kind: "count", higherIsBetter: true },
  pageviews: { label: "Pageviews", kind: "count", higherIsBetter: true },
  bounceRate: { label: "Bounce rate", kind: "percent", higherIsBetter: false },
  avgDuration: { label: "Avg. session", kind: "duration", higherIsBetter: true },
  pagesPerSession: { label: "Pages per session", kind: "decimal", higherIsBetter: true },
  conversions: { label: "Conversions", kind: "count", higherIsBetter: true },
  conversionRate: { label: "Conversion rate", kind: "percent", higherIsBetter: true },
  revenue: { label: "Goal value", kind: "money", higherIsBetter: true },
  newUsers: { label: "New visitors", kind: "count", higherIsBetter: true },
};

export const METRIC_IDS = Object.keys(METRICS) as MetricId[];

export const EVENT_ALERTS = { deployFailed: "Failed deploy", monitorDown: "Site down or back up" } as const;
export const isEventMetric = (metric: AlertMetric): metric is EventMetric => metric in EVENT_ALERTS;
export const alertLabel = (metric: AlertMetric) => (isEventMetric(metric) ? EVENT_ALERTS[metric] : METRICS[metric].label);
