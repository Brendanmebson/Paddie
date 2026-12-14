"use client";

import { Bug } from "lucide-react";
import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { ErrorGroup } from "@/data/source";
import { completeSeries, formatDateTime } from "@/lib/dates";
import { formatPercent } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { MetricStrip, type Metric } from "../data/metric-strip";
import { Modal } from "../ui/overlay";
import { EmptyState, Panel } from "../ui/panel";
import { trendChart } from "./charts";
import { useQueryData } from "./shared";

export function Errors() {
  const { query, timezone } = useDashboard();
  const data = useQueryData("errors", () => dataSource.errors(query));
  const forms = useQueryData("forms", () => dataSource.forms(query));
  const [detail, setDetail] = useState<ErrorGroup | null>(null);

  const totals = useMemo(() => data?.starts.map((_, i) => data.groups.reduce((sum, g) => sum + (g.series[i] ?? 0), 0)), [data]);
  const chart = useMemo(() => data && totals && trendChart({ starts: data.starts, granularity: data.granularity, timezone, name: "Errors", values: totals }), [data, totals, timezone]);
  const detailChart = useMemo(() => (data && detail ? trendChart({ starts: data.starts, granularity: data.granularity, timezone, name: "Occurrences", values: detail.series }) : undefined), [data, detail, timezone]);

  const metrics: Metric[] | undefined = data &&
    totals && [
      { label: "Errors", value: totals.reduce((a, b) => a + b, 0), kind: "count", series: completeSeries(data.starts, totals) },
      { label: "Error groups", value: data.groups.length, kind: "count" },
      { label: "Affected sessions", value: data.sessions ?? data.groups.reduce((sum, g) => sum + g.sessions, 0), kind: "count" },
      { label: "Failed form submissions", value: forms?.reduce((sum, f) => sum + f.failure, 0) ?? Number.NaN, kind: "count" },
    ];
  const when = (ms: number) => formatDateTime(ms, timezone);

  return (
    <>
      <MetricStrip metrics={metrics} />
      <ChartPanel title="Errors over time" data={chart} height={200} />
      <Panel id="js" title="JavaScript errors" subtitle="Grouped by message and source">
        <DataTable
          label="JavaScript errors"
          rows={data?.groups}
          rowKey={(r) => r.id}
          onSelect={setDetail}
          empty={
            <EmptyState icon={Bug} title="No errors in this range">
              The tracker reports uncaught JavaScript errors with their source and line.
            </EmptyState>
          }
          columns={[
            { header: "Message", value: (r) => r.message },
            { header: "Source", value: (r) => r.source, cell: (r) => <span className="font-mono text-xs">{r.source}</span> },
            { header: "Count", numeric: true, value: (r) => r.count },
            { header: "Sessions", numeric: true, value: (r) => r.sessions },
            { header: "First seen", numeric: true, value: (r) => r.firstSeen, cell: (r) => when(r.firstSeen) },
            { header: "Last seen", numeric: true, value: (r) => r.lastSeen, cell: (r) => when(r.lastSeen) },
          ]}
        />
      </Panel>
      <Panel id="failed-forms" title="Failed form submissions">
        <DataTable
          label="Failed forms"
          searchable={false}
          rows={forms?.filter((f) => f.failure > 0)}
          rowKey={(r) => r.form}
          columns={[
            { header: "Form", value: (r) => r.form },
            { header: "Failures", numeric: true, value: (r) => r.failure },
            { header: "Failure rate", numeric: true, value: (r) => r.failure / (r.success + r.failure), cell: (r) => formatPercent(r.failure / (r.success + r.failure)) },
          ]}
        />
      </Panel>
      <Modal variant="drawer" open={detail !== null} onOpenChange={(o) => !o && setDetail(null)} title="Error detail" description={detail?.source}>
        {detail && (
          <div className="flex flex-col gap-3">
            <p className="rounded-md border border-border bg-surface-2 p-3 font-mono text-xs">{detail.message}</p>
            {detail.stack && (
              <pre aria-label="Stack trace" tabIndex={0} className="max-h-48 overflow-auto rounded-md border border-border p-3 font-mono text-xs text-text-2">
                {detail.stack}
              </pre>
            )}
            <dl className="grid grid-cols-2 gap-2 text-sm">
              {[["Occurrences", detail.count], ["Affected sessions", detail.sessions], ["First seen in range", when(detail.firstSeen)], ["Last seen", when(detail.lastSeen)]].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-text-3">{label}</dt>
                  <dd className="num font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <ChartPanel title="Occurrences over time" data={detailChart} height={180} />
          </div>
        )}
      </Modal>
    </>
  );
}
