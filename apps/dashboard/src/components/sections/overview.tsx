"use client";

import { ArrowRight, Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { Summary } from "@/data/source";
import type { MetricId, Project } from "@/data/types";
import { METRIC_HUE, seriesStyle } from "@/lib/colors";
import { change, METRICS } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useRecentAlerts } from "@/lib/use-alerts";
import { LIVE } from "@/lib/supabase/env";
import { useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { ProjectIcon } from "../data/project-icon";
import { MetricStrip, metricFrom } from "../data/metric-strip";
import { Delta, Num } from "../data/num";
import { Segmented } from "../ui/field";
import { Icon } from "../ui/icon";
import { EmptyState, Panel, Skeleton } from "../ui/panel";
import { trendChart } from "./charts";
import { BreakdownTable, useQueryData } from "./shared";

// Conversions wait for goals in Phase 4.
const HEADLINE: MetricId[] = ["users", "sessions", "pageviews", "bounceRate", "avgDuration", LIVE ? "pagesPerSession" : "conversionRate"];
const CHARTED: MetricId[] = LIVE ? ["sessions", "users", "pageviews"] : ["sessions", "users", "pageviews", "conversions"];
// Where each headline figure is explained. Live data only has the Traffic report so far.
const DETAIL: Partial<Record<MetricId, string>> = LIVE
  ? { users: "/traffic", sessions: "/traffic", pageviews: "/behavior", bounceRate: "/traffic" }
  : { users: "/audience", sessions: "/traffic", pageviews: "/behavior", bounceRate: "/traffic", avgDuration: "/audience", conversionRate: "/conversions" };

export function LiveVisitors() {
  const { projectId, href } = useDashboard();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 10_000);
    return () => clearInterval(timer);
  }, []);
  const live = useData(`live-now|${projectId}`, () => dataSource.liveVisitors(), tick);
  const count = live ? (projectId === "all" ? Object.values(live).reduce((a, b) => a + b, 0) : (live[projectId] ?? 0)) : null;
  return (
    <Link href={href("/realtime")} className="inline-flex h-7 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-xs text-text-2 hover:bg-surface-3">
      <span aria-hidden className={`size-1.5 rounded-full ${count ? "bg-positive" : "bg-border-strong"}`} />
      <span className="num font-semibold text-text">{count ?? "-"}</span>
      active in the last 5 minutes
      <Icon icon={ArrowRight} />
    </Link>
  );
}

export function Overview() {
  const { query, compare, timezone, currency, projectId, projects, href, compareLabel } = useDashboard();
  const [metric, setMetric] = useState<MetricId>("sessions");
  const summary = useQueryData("summary", () => dataSource.summary(query, compare === "off" ? "previous" : compare));
  const pages = useQueryData("top-pages", () => dataSource.pages(query));
  const sources = useQueryData("top-sources", () => dataSource.breakdown(query, "channel", compare));
  const goals = useQueryData("goals", () => dataSource.goals(query, "previous"));
  const annotations = useCollection("annotations").items;
  const alerts = useRecentAlerts();

  const trend = useMemo(
    () =>
      summary &&
      trendChart({
        starts: summary.starts,
        granularity: summary.granularity,
        timezone,
        currency,
        name: METRICS[metric].label,
        kind: METRICS[metric].kind,
        values: summary.series.map((t) => t[metric]),
        previous: compare === "off" ? null : summary.previousSeries?.map((t) => t[metric]),
        previousName: compare === "year" ? "Same period last year" : "Previous period",
        annotations: projectId === "all" ? [] : annotations,
      }),
    [summary, metric, compare, timezone, currency, annotations, projectId],
  );

  const goalName = useCallback((id: string) => projects?.find((p) => p.id === id)?.name ?? id, [projects]);

  return (
    <>
      <MetricStrip
        count={6}
        metrics={summary && HEADLINE.map((id) => metricFrom(id, summary, DETAIL[id]))}
      />
      <div style={seriesStyle(METRIC_HUE[metric])}>
        <ChartPanel
          title={`${METRICS[metric].label} over time`}
          data={trend}
          height={280}
          actions={<Segmented label="Charted metric" value={metric} onChange={setMetric} options={CHARTED.map((id) => ({ value: id, label: METRICS[id].label }))} />}
        />
      </div>
      {projectId === "all" && <ProjectBreakdown />}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Top pages" actions={<MoreLink to={href("/behavior")} label="All pages" />}>
          <DataTable
            label="Top pages"
            searchable={false}
            pageSize={6}
            rows={pages}
            rowKey={(r) => r.path}
            columns={[
              { header: "Page", value: (r) => r.path },
              { header: "Views", numeric: true, value: (r) => r.views, cell: (r) => <Num value={r.views} /> },
              { header: "Visitors", numeric: true, value: (r) => r.visitors, cell: (r) => <Num value={r.visitors} /> },
              { header: "Avg. time", numeric: true, value: (r) => r.avgTime, cell: (r) => <Num value={r.avgTime} kind="duration" /> },
            ]}
          />
        </Panel>
        <Panel title="Top sources" actions={<MoreLink to={href("/traffic")} label="All sources" />}>
          <BreakdownTable compact label="Top sources" heading="Channel" rows={sources} pageSize={7} />
        </Panel>
      </div>
      {!LIVE && <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Goals" subtitle={`Conversion rate ${compareLabel}`} className="xl:col-span-2" actions={<MoreLink to={href("/conversions")} label="All goals" />}>
          {!goals ? (
            <Skeleton className="h-24 w-full" />
          ) : goals.results.length === 0 ? (
            <EmptyState icon={Bell} title="No goals yet">
              Define a goal in Conversions to see how often visitors complete it.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {goals.results.map((g) => (
                <li key={g.goal.id} className="flex items-center gap-4 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{g.goal.name}</span>
                    <span className="block truncate text-xs text-text-3">{projectId === "all" ? goalName(g.goal.projectId) : g.goal.match}</span>
                  </span>
                  <span className="num w-16 text-right">
                    <Num value={g.conversions} />
                  </span>
                  <span className="num w-16 text-right font-semibold">
                    <Num value={g.rate} kind="percent" />
                  </span>
                  <span className="w-28 text-right">
                    <Delta ratio={change(g.rate, g.previousRate)} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Recent alerts" subtitle="Checked against yesterday" actions={<MoreLink to={href("/alerts")} label="Alert rules" />}>
          {!alerts ? (
            <Skeleton className="h-24 w-full" />
          ) : alerts.length === 0 ? (
            <p className="py-4 text-sm text-text-3">{projectId === "all" ? "Choose a project to see its alerts." : "No alerts were triggered."}</p>
          ) : (
            <ul className="divide-y divide-border">
              {alerts.map((a) => (
                <li key={a.id} className="flex items-start gap-2 py-2 text-sm">
                  <Icon icon={Bell} className="mt-0.5 text-warning" />
                  {a.text}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>}
    </>
  );
}

type ProjectRow = { project: Project; summary: Summary };

function ProjectBreakdown() {
  const { projects, query, compare, update } = useDashboard();
  const rows = useQueryData("per-project", async () =>
    Promise.all(
      (projects ?? []).map(async (p) => ({ project: p, summary: await dataSource.summary({ ...query, projectId: p.id }, compare === "off" ? "previous" : compare) })),
    ),
  );
  return (
    <Panel title="Projects" subtitle="Each project over the selected range">
      <DataTable
        label="Projects"
        rows={rows}
        searchable={false}
        rowKey={(r) => r.project.id}
        onSelect={(r) => update({ project: r.project.id })}
        sortBy={1}
        columns={[
          {
            header: "Project",
            value: (r) => r.project.name,
            cell: (r) => (
              <span className="inline-flex items-center gap-2">
                <ProjectIcon project={r.project} />
                {r.project.name}
              </span>
            ),
          },
          { header: "Sessions", numeric: true, value: (r) => r.summary.totals.sessions, cell: (r) => <Num value={r.summary.totals.sessions} /> },
          { header: "Change", numeric: true, value: (r) => change(r.summary.totals.sessions, r.summary.previousTotals?.sessions) ?? Number.NaN, cell: (r) => <Delta ratio={change(r.summary.totals.sessions, r.summary.previousTotals?.sessions)} /> },
          { header: "Visitors", numeric: true, value: (r) => r.summary.totals.users, cell: (r) => <Num value={r.summary.totals.users} /> },
          ...(LIVE ? [] : [{ header: "Conv. rate", numeric: true, value: (r: ProjectRow) => r.summary.totals.conversionRate, cell: (r: ProjectRow) => <Num value={r.summary.totals.conversionRate} kind="percent" /> }]),
        ]}
      />
    </Panel>
  );
}

export function MoreLink({ to, label }: { to: string; label: string }) {
  return (
    <Link href={to} className="inline-flex items-center gap-1 rounded-full bg-(--series-solid) px-2.5 py-1 text-xs font-semibold text-on-solid hover:brightness-110">
      {label}
      <Icon icon={ArrowRight} />
    </Link>
  );
}
