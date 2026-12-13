"use client";

import { ArrowLeft, ArrowRight, GripVertical, LayoutGrid, Maximize2, Minimize2, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { Dashboard, MetricId, Widget, WidgetKind } from "@/data/types";
import { cn } from "@/lib/cn";
import { METRIC_IDS, METRICS } from "@/lib/format";
import { METRIC_HUE, seriesStyle } from "@/lib/colors";
import { useDashboard } from "@/lib/state";
import { newId, useCollection } from "@/lib/use-collection";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { MetricStrip, metricFrom } from "../data/metric-strip";
import { Num } from "../data/num";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";
import { EmptyState, Panel, Skeleton } from "../ui/panel";
import { trendChart } from "./charts";
import { BreakdownTable, useQueryData } from "./shared";

const KINDS: Record<WidgetKind, string> = { metric: "Headline figure", trend: "Trend chart", pages: "Top pages", sources: "Top sources", goals: "Goals" };

export function Dashboards() {
  const { projectId } = useDashboard();
  const dashboards = useCollection("dashboards");
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ kind: WidgetKind; metric: MetricId }>({ kind: "metric", metric: "sessions" });
  const [dragged, setDragged] = useState<string | null>(null);

  if (projectId === "all") {
    return (
      <Panel title="Dashboards">
        <EmptyState icon={LayoutGrid} title="Choose a project">
          Dashboards are saved per project. Pick one from the selector at the top left.
        </EmptyState>
      </Panel>
    );
  }
  if (!dashboards.items) return <Skeleton className="h-64 w-full" />;
  const current = dashboards.items.find((d) => d.id === selectedId) ?? dashboards.items.find((d) => d.isDefault) ?? dashboards.items[0];

  const save = (layout: Widget[]) => current && void dashboards.save({ ...current, layout });
  const move = (id: string, to: number) => {
    if (!current) return;
    const from = current.layout.findIndex((w) => w.id === id);
    if (from < 0 || to < 0 || to >= current.layout.length) return;
    const next = [...current.layout];
    next.splice(to, 0, ...next.splice(from, 1));
    save(next);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {current && (
          <Select aria-label="Dashboard" value={current.id} onChange={(e) => setSelectedId(e.target.value)}>
            {dashboards.items.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        )}
        <Button size="sm" onClick={() => setCreating("")}>
          <Icon icon={Plus} />
          New dashboard
        </Button>
        {current && (
          <Button size="sm" variant="ghost" onClick={() => void dashboards.remove(current.id)}>
            <Icon icon={Trash2} />
            Delete
          </Button>
        )}
        {current && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Select aria-label="Widget type" value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value as WidgetKind })}>
              {Object.entries(KINDS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
            {(adding.kind === "metric" || adding.kind === "trend") && (
              <Select aria-label="Widget metric" value={adding.metric} onChange={(e) => setAdding({ ...adding, metric: e.target.value as MetricId })}>
                {METRIC_IDS.map((m) => (
                  <option key={m} value={m}>{METRICS[m].label}</option>
                ))}
              </Select>
            )}
            <Button size="sm" variant="primary" onClick={() => save([...current.layout, { id: newId("widget"), ...adding, width: adding.kind === "metric" ? 1 : 2 }])}>
              Add widget
            </Button>
          </div>
        )}
      </div>

      {!current || current.layout.length === 0 ? (
        <Panel title={current?.name ?? "Dashboards"}>
          <EmptyState icon={LayoutGrid} title={current ? "This dashboard is empty" : "No dashboards yet"}>
            {current ? "Pick a widget type above and add it. Drag widgets by their handle to arrange them." : "Create a dashboard to collect the figures you check most."}
          </EmptyState>
        </Panel>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {current.layout.map((widget, i) => (
            <li
              key={widget.id}
              onDragOver={(e) => dragged && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged) move(dragged, i);
                setDragged(null);
              }}
              className={cn("flex min-w-0 flex-col gap-1", widget.width === 2 && "lg:col-span-2", dragged === widget.id && "opacity-50")}
            >
              <div className="flex items-center gap-1 text-xs text-text-3">
                <span
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", widget.id);
                    setDragged(widget.id);
                  }}
                  onDragEnd={() => setDragged(null)}
                  className="flex cursor-grab items-center gap-1"
                  title="Drag to move"
                >
                  <Icon icon={GripVertical} />
                  {KINDS[widget.kind]}
                </span>
                <span className="ml-auto flex">
                  <Button variant="ghost" size="icon" className="size-6" aria-label={`Move ${KINDS[widget.kind]} widget ${i + 1} earlier`} disabled={i === 0} onClick={() => move(widget.id, i - 1)}>
                    <Icon icon={ArrowLeft} />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-6" aria-label={`Move ${KINDS[widget.kind]} widget ${i + 1} later`} disabled={i === current.layout.length - 1} onClick={() => move(widget.id, i + 1)}>
                    <Icon icon={ArrowRight} />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-6" aria-label={widget.width === 2 ? "Make widget half width" : "Make widget full width"} onClick={() => save(current.layout.map((w) => (w.id === widget.id ? { ...w, width: w.width === 2 ? 1 : 2 } : w)))}>
                    <Icon icon={widget.width === 2 ? Minimize2 : Maximize2} />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-6" aria-label={`Remove ${KINDS[widget.kind]} widget ${i + 1}`} onClick={() => save(current.layout.filter((w) => w.id !== widget.id))}>
                    <Icon icon={Trash2} />
                  </Button>
                </span>
              </div>
              <WidgetView widget={widget} />
            </li>
          ))}
        </ul>
      )}

      <Modal open={creating !== null} onOpenChange={(o) => !o && setCreating(null)} title="New dashboard">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!creating?.trim()) return;
            const dashboard: Dashboard = { id: newId("dashboard"), projectId, name: creating.trim(), isDefault: false, layout: [] };
            void dashboards.save(dashboard);
            setSelectedId(dashboard.id);
            setCreating(null);
          }}
        >
          <Field label="Name" className="flex-1">
            {(p) => <Input {...p} value={creating ?? ""} onChange={(e) => setCreating(e.target.value)} />}
          </Field>
          <Button type="submit" variant="primary">Create</Button>
        </form>
      </Modal>
    </>
  );
}

function WidgetView({ widget }: { widget: Widget }) {
  const { query, compare, timezone, currency } = useDashboard();
  const summary = useQueryData("summary", () => dataSource.summary(query, compare === "off" ? "previous" : compare));
  const meta = METRICS[widget.metric];
  const chart = useMemo(
    () => summary && trendChart({ starts: summary.starts, granularity: summary.granularity, timezone, currency, name: meta.label, kind: meta.kind, values: summary.series.map((t) => t[widget.metric]) }),
    [summary, meta, widget.metric, timezone, currency],
  );

  if (widget.kind === "metric") return <MetricStrip count={1} note={false} metrics={summary && [metricFrom(widget.metric, summary)]} />;
  if (widget.kind === "trend")
    return (
      <div className="contents" style={seriesStyle(METRIC_HUE[widget.metric])}>
        <ChartPanel title={`${meta.label} over time`} data={chart} height={220} />
      </div>
    );
  if (widget.kind === "pages") return <PagesWidget />;
  if (widget.kind === "sources") return <SourcesWidget />;
  return <GoalsWidget />;
}

function PagesWidget() {
  const { query } = useDashboard();
  const pages = useQueryData("top-pages", () => dataSource.pages(query));
  return (
    <Panel title="Top pages" className="flex-1">
      <DataTable label="Top pages widget" searchable={false} pageSize={6} rows={pages} rowKey={(r) => r.path} columns={[{ header: "Page", value: (r) => r.path }, { header: "Views", numeric: true, value: (r) => r.views, cell: (r) => <Num value={r.views} /> }]} />
    </Panel>
  );
}

function SourcesWidget() {
  const { query, compare } = useDashboard();
  const rows = useQueryData("breakdown-channel", () => dataSource.breakdown(query, "channel", compare));
  return (
    <Panel title="Top sources" className="flex-1">
      <BreakdownTable compact label="Top sources widget" heading="Channel" rows={rows} pageSize={6} />
    </Panel>
  );
}

function GoalsWidget() {
  const { query } = useDashboard();
  const goals = useQueryData("goals", () => dataSource.goals(query, "previous"));
  return (
    <Panel title="Goals" className="flex-1">
      <DataTable label="Goals widget" searchable={false} rows={goals?.results} rowKey={(r) => r.goal.id} columns={[{ header: "Goal", value: (r) => r.goal.name }, { header: "Conversions", numeric: true, value: (r) => r.conversions }, { header: "Rate", numeric: true, value: (r) => r.rate, cell: (r) => <Num value={r.rate} kind="percent" /> }]} />
    </Panel>
  );
}
