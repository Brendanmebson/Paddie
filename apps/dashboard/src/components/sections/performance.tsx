"use client";

import { VITAL_THRESHOLDS, type VitalName } from "@paddie/shared";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import { change, formatPercent, formatValue, type ValueKind } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { Delta, Num } from "../data/num";
import { Icon } from "../ui/icon";
import { Badge, Panel, Skeleton } from "../ui/panel";
import { trendChart } from "./charts";
import { useQueryData } from "./shared";

const NAMES: Record<VitalName, string> = {
  LCP: "Largest Contentful Paint",
  INP: "Interaction to Next Paint",
  CLS: "Cumulative Layout Shift",
  FCP: "First Contentful Paint",
  TTFB: "Time to First Byte",
};

const kindOf = (name: VitalName): ValueKind => (VITAL_THRESHOLDS[name].unit === "ms" ? "ms" : "cls");

function Rating({ name, value }: { name: VitalName; value: number }) {
  if (!Number.isFinite(value)) return <Badge>No data</Badge>;
  const t = VITAL_THRESHOLDS[name];
  const [tone, icon, label] =
    value <= t.good ? (["positive", CircleCheck, "Good"] as const) : value > t.poor ? (["negative", CircleAlert, "Poor"] as const) : (["warning", TriangleAlert, "Needs work"] as const);
  return (
    <Badge tone={tone}>
      <Icon icon={icon} />
      {label}
    </Badge>
  );
}

export function Performance() {
  const { query, compare, timezone, version, key, compareLabel } = useDashboard();
  const [vital, setVital] = useState<VitalName>("LCP");
  const data = useQueryData("vitals", () => dataSource.vitals(query, compare === "off" ? "previous" : compare));
  const slow = useData(`slow|${key}|${vital}`, () => dataSource.slowPages(query, vital), version);
  const selected = data?.vitals.find((v) => v.name === vital);
  const chart = useMemo(
    () =>
      data && selected && trendChart({ starts: data.starts, granularity: data.granularity, timezone, name: `${vital} 75th percentile`, kind: kindOf(vital), values: selected.series, thresholds: VITAL_THRESHOLDS[vital] }),
    [data, selected, vital, timezone],
  );

  return (
    <>
      <section id="vitals" aria-label="Core Web Vitals" className="flex flex-col gap-4">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-px overflow-hidden rounded-lg border border-border bg-border">
          {!data
            ? Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="bg-surface p-3">
                  <Skeleton className="h-24 w-full" />
                </div>
              ))
            : data.vitals.map((v) => (
                <button key={v.name} type="button" aria-pressed={v.name === vital} onClick={() => setVital(v.name)} className="flex flex-col items-start gap-1.5 bg-surface p-3 text-left hover:bg-surface-2 aria-pressed:shadow-[inset_0_3px_0_var(--series)]">
                  <span className="text-xs font-medium text-text-3" title={NAMES[v.name]}>
                    {v.name}
                    <span className="sr-only">, {NAMES[v.name]}</span> · p75
                  </span>
                  <span className="text-2xl font-semibold leading-tight">
                    <Num value={v.p75} kind={kindOf(v.name)} />
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Rating name={v.name} value={v.p75} />
                    <Delta ratio={change(v.p75, v.previousP75)} higherIsBetter={false} />
                  </span>
                  <span className="mt-1 flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full" aria-hidden>
                    <span className="bg-positive" style={{ width: `${v.distribution.good * 100}%` }} />
                    <span className="bg-warning" style={{ width: `${v.distribution.needsImprovement * 100}%` }} />
                    <span className="bg-negative" style={{ width: `${v.distribution.poor * 100}%` }} />
                  </span>
                  <span className="num text-xs text-text-3">
                    {formatPercent(v.distribution.good)} good, {formatPercent(v.distribution.poor)} poor
                  </span>
                </button>
              ))}
        </div>
        <p className="text-xs text-text-3">Change shown {compareLabel}. Select a metric to chart it. Lower is better for all five.</p>
        <ChartPanel title={`${NAMES[vital]} (p75)`} data={chart} footer={<p className="mt-1 text-xs text-text-3">Dashed lines mark the good and poor thresholds: {formatValue(VITAL_THRESHOLDS[vital].good, kindOf(vital))} and {formatValue(VITAL_THRESHOLDS[vital].poor, kindOf(vital))}.</p>} />
        <Panel title="Distribution">
          <DataTable
            label="Vitals distribution"
            searchable={false}
            rows={data?.vitals}
            rowKey={(r) => r.name}
            columns={[
              { header: "Metric", value: (r) => r.name },
              { header: "p75", numeric: true, value: (r) => r.p75, cell: (r) => <Num value={r.p75} kind={kindOf(r.name)} /> },
              { header: "p95", numeric: true, value: (r) => r.p95, cell: (r) => <Num value={r.p95} kind={kindOf(r.name)} /> },
              { header: "Good", numeric: true, value: (r) => r.distribution.good, cell: (r) => formatPercent(r.distribution.good) },
              { header: "Needs work", numeric: true, value: (r) => r.distribution.needsImprovement, cell: (r) => formatPercent(r.distribution.needsImprovement) },
              { header: "Poor", numeric: true, value: (r) => r.distribution.poor, cell: (r) => formatPercent(r.distribution.poor) },
            ]}
          />
        </Panel>
      </section>
      <Panel id="slow" title={`Slowest pages by ${vital}`}>
        <DataTable
          label="Slowest pages"
          rows={slow}
          rowKey={(r) => r.path}
          columns={[
            { header: "Page", value: (r) => r.path },
            { header: "Samples", numeric: true, value: (r) => r.samples, cell: (r) => <Num value={r.samples} /> },
            { header: "p75", numeric: true, value: (r) => r.p75, cell: (r) => <Num value={r.p75} kind={kindOf(vital)} /> },
            { header: "p95", numeric: true, value: (r) => r.p95, cell: (r) => <Num value={r.p95} kind={kindOf(vital)} /> },
            { header: "Rating", value: (r) => (r.p75 <= VITAL_THRESHOLDS[vital].good ? "Good" : r.p75 > VITAL_THRESHOLDS[vital].poor ? "Poor" : "Needs work"), cell: (r) => <Rating name={vital} value={r.p75} />, facet: true },
          ]}
        />
      </Panel>
    </>
  );
}
