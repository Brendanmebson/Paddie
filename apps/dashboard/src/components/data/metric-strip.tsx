"use client";

import Link from "next/link";
import type { MetricId } from "@/data/types";
import { completeSeries } from "@/lib/dates";
import { change, formatExact, METRICS, type ValueKind } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { Skeleton } from "../ui/panel";
import { Delta, Num } from "./num";
import { Sparkline } from "./sparkline";

export type Metric = {
  label: string;
  value: number;
  previous?: number | null;
  series?: number[];
  kind: ValueKind;
  higherIsBetter?: boolean;
  /** Section that explains the number. */
  to?: string;
};

export function metricFrom(
  id: MetricId,
  summary: { totals: Record<MetricId, number>; previousTotals: Record<MetricId, number> | null; series: Record<MetricId, number>[]; starts: number[] },
  to?: string,
): Metric {
  const meta = METRICS[id];
  return {
    label: meta.label,
    kind: meta.kind,
    higherIsBetter: meta.higherIsBetter,
    value: summary.totals[id],
    previous: summary.previousTotals?.[id] ?? null,
    series: completeSeries(summary.starts, summary.series.map((t) => t[id])),
    to,
  };
}

/** Headline figures as one divided band, which keeps them comparable at a glance. */
export function MetricStrip({ metrics, loading, count = 4, note = true }: { metrics: Metric[] | undefined; loading?: boolean; count?: number; note?: boolean }) {
  const { currency, href, compareLabel } = useDashboard();
  const wrapper = "grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-px overflow-hidden rounded-lg border border-border bg-border";

  if (loading || !metrics) {
    return (
      <div className={wrapper} aria-busy="true" aria-label="Loading headline figures">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 bg-surface p-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-7 w-full" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div>
      <dl className={wrapper}>
        {metrics.map((m) => (
          <div key={m.label} data-metric={m.label} className="relative flex flex-col gap-1 bg-surface p-3 has-[a:hover]:bg-surface-2">
            <dt className="text-xs font-medium text-text-3">
              {m.to ? (
                <Link
                  href={href(m.to)}
                  className="after:absolute after:inset-0"
                  aria-label={`${m.label}: ${formatExact(m.value, m.kind, currency)}. Open the detailed report.`}
                >
                  {m.label}
                </Link>
              ) : (
                m.label
              )}
            </dt>
            <dd className="relative z-10 w-fit text-2xl font-semibold leading-tight tracking-tight">
              <Num value={m.value} kind={m.kind} currency={currency} />
            </dd>
            {m.previous !== undefined && (
              <dd>
                <Delta ratio={change(m.value, m.previous)} higherIsBetter={m.higherIsBetter} />
              </dd>
            )}
            {m.series && (
              <dd className="mt-auto pt-1">
                <Sparkline values={m.series} label={`${m.label} trend over the selected range`} />
              </dd>
            )}
          </div>
        ))}
      </dl>
      {note && metrics.some((m) => m.previous !== undefined) && <p className="mt-1 text-xs text-text-3">Change shown {compareLabel}</p>}
    </div>
  );
}
