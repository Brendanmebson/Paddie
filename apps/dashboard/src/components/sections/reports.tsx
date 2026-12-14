"use client";

import { Clock, Download, FileText, Play, Save, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { DimensionId, MetricId, ReportConfig, SavedReport } from "@/data/types";
import { downloadFile, fileSlug, toCsv } from "@/lib/csv";
import { dayKey, formatDate, granularityFor } from "@/lib/dates";
import { METRIC_IDS, METRICS } from "@/lib/format";
import { FILTER_KEYS, useDashboard } from "@/lib/state";
import { LIVE } from "@/lib/supabase/env";
import { newId, useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable, type Column } from "../data/data-table";
import { Num } from "../data/num";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { EmptyState, Panel } from "../ui/panel";
import { columnChart, rankChart, trendChart } from "./charts";
import { ScheduleDialog, scheduleText } from "./schedule";

const DIMENSIONS: [DimensionId, string][] = [
  ["date", "Date"], ["channel", "Channel"], ["path", "Page"], ["entry", "Entry page"], ["referrer", "Referrer"], ["campaign", "Campaign"],
  ["source", "UTM source"], ["country", "Country"], ["city", "City"], ["device", "Device"], ["browser", "Browser"], ["os", "Operating system"],
];

/** Worked out for whole periods only on real data, so a report by page or country cannot show them. */
const BY_DATE_ONLY = new Set<MetricId>(["conversions", "conversionRate", "revenue", "newUsers"]);
const fits = (dimension: DimensionId, metric: MetricId) => !LIVE || dimension === "date" || !BY_DATE_ONLY.has(metric);

export function Reports() {
  const { query, timezone, projectId, version, key, currency, update } = useDashboard();
  const reports = useCollection("reports");
  const [config, setConfig] = useState<ReportConfig>({ dimension: "channel", metrics: ["sessions", "users"], chart: "bar", filters: {} });
  const [name, setName] = useState("");
  const [scheduling, setScheduling] = useState<SavedReport | null>(null);

  const label = DIMENSIONS.find(([d]) => d === config.dimension)?.[1] ?? config.dimension;
  const rows = useData(`report|${key}|${config.dimension}`, () => dataSource.breakdown(query, config.dimension, "off"), version);
  const named = useMemo(
    () => rows?.map((r) => ({ ...r, key: config.dimension === "date" ? (granularityFor(query) === "hour" ? `${dayKey(Number(r.key), timezone)} ${new Date(Number(r.key)).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone })}` : dayKey(Number(r.key), timezone)) : r.key })),
    [rows, config.dimension, query, timezone],
  );
  const first = config.metrics[0]!;

  const chart = useMemo(() => {
    if (!rows || !named || config.chart === "table") return undefined;
    const values = named.map((r) => r.totals[first]);
    if (config.dimension === "date") {
      if (config.chart === "bar") return columnChart(named.map((r) => r.key), [{ name: METRICS[first].label, values }]);
      return trendChart({ starts: rows.map((r) => Number(r.key)), granularity: granularityFor(query), timezone, currency, name: METRICS[first].label, kind: METRICS[first].kind, values });
    }
    const top = named.slice(0, 10);
    return config.chart === "line"
      ? columnChart(top.map((r) => r.key), [{ name: METRICS[first].label, values: top.map((r) => r.totals[first]) }], label)
      : rankChart(label, METRICS[first].label, top.map((r) => ({ label: r.key, value: r.totals[first] })), METRICS[first].kind);
  }, [rows, named, config.chart, config.dimension, first, query, timezone, currency, label]);

  const columns: Column<NonNullable<typeof named>[number]>[] = [
    { header: label, value: (r) => r.key },
    ...config.metrics.map((m) => ({ header: METRICS[m].label, numeric: true, value: (r: NonNullable<typeof named>[number]) => r.totals[m], cell: (r: NonNullable<typeof named>[number]) => <Num value={r.totals[m]} kind={METRICS[m].kind} currency={currency} /> })),
  ];
  const active = FILTER_KEYS.filter((k) => query.filters[k]);

  const toggle = (metric: MetricId) => {
    const next = config.metrics.includes(metric) ? config.metrics.filter((m) => m !== metric) : [...config.metrics, metric];
    if (next.length) setConfig({ ...config, metrics: next });
  };

  return (
    <>
      <Panel id="builder" title="Report builder" subtitle={active.length ? `Filtered by ${active.map((k) => `${k} ${query.filters[k]}`).join(", ")}` : "Use the filter bar above to narrow the report"}>
        <div className="grid gap-4 md:grid-cols-[12rem_12rem_1fr]">
          <Field label="Dimension">
            {(p) => (
              <Select {...p} value={config.dimension} onChange={(e) => {
                  const dimension = e.target.value as DimensionId;
                  const metrics = config.metrics.filter((m) => fits(dimension, m));
                  setConfig({ ...config, dimension, metrics: metrics.length ? metrics : ["sessions"] });
                }}>
                {DIMENSIONS.filter(([value]) => !LIVE || value !== "city").map(([value, text]) => (
                  <option key={value} value={value}>{text}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Chart type">
            {(p) => (
              <Select {...p} value={config.chart} onChange={(e) => setConfig({ ...config, chart: e.target.value as ReportConfig["chart"] })}>
                <option value="bar">Bar</option>
                <option value="line">{config.dimension === "date" ? "Line" : "Column"}</option>
                <option value="table">Table only</option>
              </Select>
            )}
          </Field>
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-text-2">Metrics (the first one selected is charted)</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {METRIC_IDS.filter((m) => fits(config.dimension, m)).map((m) => (
                <label key={m} className="flex items-center gap-1.5 text-sm text-text-2">
                  <input type="checkbox" className="size-3.5 accent-[var(--accent)]" checked={config.metrics.includes(m)} onChange={() => toggle(m)} />
                  {METRICS[m].label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <form
          className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || projectId === "all") return;
            void reports.save({ id: newId(), projectId, name: name.trim(), createdAt: Date.now(), config: { ...config, filters: query.filters } });
            setName("");
          }}
        >
          <Field label="Report name" className="w-64" hint={projectId === "all" ? "Choose one project to save reports." : undefined}>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Button type="submit" disabled={!name.trim() || projectId === "all"}>
            <Icon icon={Save} />
            Save report
          </Button>
          <Button
            variant="ghost"
            className="ml-auto"
            disabled={!named?.length}
            onClick={() => downloadFile(`${fileSlug(name || `report-by-${label}`)}.csv`, toCsv(columns.map((c) => c.header), named!.map((r) => columns.map((c) => c.value(r)))), "text/csv")}
          >
            <Icon icon={Download} />
            Export CSV
          </Button>
        </form>
      </Panel>

      {config.chart !== "table" && <ChartPanel title={`${METRICS[first].label} by ${label.toLowerCase()}`} data={chart} height={300} />}
      <Panel title="Report data">
        <DataTable label="Report data" rows={named} columns={columns} rowKey={(r) => r.key} pageSize={12} />
      </Panel>

      <Panel id="saved" title="Saved reports" subtitle="Schedule a report to have it sent each day, week or month">
        <DataTable
          label="Saved reports"
          searchable={false}
          rows={reports.items}
          rowKey={(r) => r.id}
          empty={
            <EmptyState icon={FileText} title="No saved reports">
              Build a report above, name it and save it to reopen it here.
            </EmptyState>
          }
          columns={[
            { header: "Name", value: (r) => r.name },
            { header: "Dimension", value: (r) => DIMENSIONS.find(([d]) => d === r.config.dimension)?.[1] ?? r.config.dimension },
            { header: "Metrics", value: (r) => r.config.metrics.map((m) => METRICS[m].label).join(", ") },
            { header: "Schedule", value: (r) => scheduleText(r.schedule) },
            { header: "Created", numeric: true, value: (r) => r.createdAt, cell: (r) => formatDate(r.createdAt, timezone) },
            {
              header: "Actions",
              numeric: true,
              actions: true,
              value: () => "",
              cell: (r) => (
                <span className="inline-flex gap-1">
                  <Button
                    size="sm"
                    aria-label={`Open report ${r.name}`}
                    onClick={() => {
                      setConfig(r.config);
                      setName("");
                      update({ filters: r.config.filters });
                      document.getElementById("builder")?.scrollIntoView();
                    }}
                  >
                    <Icon icon={Play} />
                    Open
                  </Button>
                  <Button size="sm" aria-label={`Schedule report ${r.name}`} onClick={() => setScheduling(r)}>
                    <Icon icon={Clock} />
                    Schedule
                  </Button>
                  <Button variant="ghost" size="icon" className="size-7" aria-label={`Delete report ${r.name}`} onClick={() => void reports.remove(r.id)}>
                    <Icon icon={Trash2} />
                  </Button>
                </span>
              ),
            },
          ]}
        />
      </Panel>
      {scheduling && (
        <ScheduleDialog
          report={scheduling}
          onClose={() => setScheduling(null)}
          onSave={async (schedule) => {
            await reports.save({ ...scheduling, schedule });
            setScheduling(null);
          }}
        />
      )}
    </>
  );
}
