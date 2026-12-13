"use client";

import { useEffect, useMemo, useState } from "react";
import { dataSource } from "@/data";
import { formatBucket, formatDateTime } from "@/lib/dates";
import { formatPercent } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { MetricStrip, type Metric } from "../data/metric-strip";
import { Num } from "../data/num";
import { Badge, Panel } from "../ui/panel";
import { columnChart } from "./charts";

export function Admin() {
  const { version, timezone } = useDashboard();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const data = useData("admin", () => dataSource.admin(), version + tick);
  const totals = useMemo(() => data?.hours.map((_, i) => data.projects.reduce((sum, p) => sum + (p.series[i] ?? 0), 0)), [data]);
  const chart = useMemo(
    () => data && columnChart(data.hours.map((h) => formatBucket(h, "hour", timezone)), data.projects.slice(0, 6).map((p) => ({ name: p.name, values: p.series })), "Hour", true),
    [data, timezone],
  );
  const metrics: Metric[] | undefined = data && totals && [
    { label: "Events, last 24 hours", value: totals.reduce((a, b) => a + b, 0), kind: "count", series: totals },
    { label: "Rejected events", value: data.projects.reduce((s, p) => s + p.rejected24h, 0), kind: "count" },
    { label: "Projects receiving", value: data.projects.filter((p) => p.events24h > 0).length, kind: "count" },
  ];
  const name = (id: string) => data?.projects.find((p) => p.projectId === id)?.name ?? id;

  return (
    <>
      <p className="text-sm text-text-3">Ingest figures are simulated until the ingest function is built.</p>
      <MetricStrip count={3} metrics={metrics} />
      <ChartPanel title="Event volume by project" subtitle="Last 24 hours, simulated" data={chart} />
      <Panel title="Ingest health">
        <DataTable
          label="Ingest health"
          searchable={false}
          rows={data?.projects}
          rowKey={(r) => r.projectId}
          columns={[
            { header: "Project", value: (r) => r.name },
            { header: "Status", value: (r) => (r.events24h ? "Receiving" : "Silent"), cell: (r) => <Badge tone={r.events24h ? "positive" : "warning"}>{r.events24h ? "Receiving" : "Silent"}</Badge> },
            { header: "Events 24h", numeric: true, value: (r) => r.events24h, cell: (r) => <Num value={r.events24h} /> },
            { header: "Rejected", numeric: true, value: (r) => r.rejected24h },
            { header: "Reject rate", numeric: true, value: (r) => (r.events24h ? r.rejected24h / (r.events24h + r.rejected24h) : 0), cell: (r) => formatPercent(r.events24h ? r.rejected24h / (r.events24h + r.rejected24h) : 0) },
            { header: "Last event", numeric: true, value: (r) => r.lastEventAt ?? 0, cell: (r) => (r.lastEventAt ? formatDateTime(r.lastEventAt, timezone) : "Never") },
          ]}
        />
      </Panel>
      <Panel title="Pipeline errors">
        <DataTable
          label="Pipeline errors"
          searchable={false}
          rows={data?.errors}
          rowKey={(r) => `${r.projectId}${r.at}`}
          columns={[
            { header: "Time", value: (r) => r.at, cell: (r) => formatDateTime(r.at, timezone) },
            { header: "Project", value: (r) => name(r.projectId) },
            { header: "Reason", value: (r) => r.reason },
          ]}
        />
      </Panel>
    </>
  );
}
