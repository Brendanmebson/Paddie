"use client";

import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { EventRow } from "@/data/source";
import { formatBucket } from "@/lib/dates";
import { formatPercent } from "@/lib/format";
import { LIVE } from "@/lib/supabase/env";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { ChartPanel, type ChartData } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { baseOption, escapeHtml } from "../data/echart";
import { MetricStrip, metricFrom } from "../data/metric-strip";
import { Num } from "../data/num";
import { Sparkline } from "../data/sparkline";
import { Button } from "../ui/button";
import { Segmented, Select } from "../ui/field";
import { Modal } from "../ui/overlay";
import { Panel, Skeleton } from "../ui/panel";
import { columnChart, trendChart } from "./charts";
import { useQueryData } from "./shared";

/** Sankey node names carry a side suffix so that the same page can appear on both sides. */
const clean = (name: string) => name.split("\u0001")[0] as string;

export function Behavior() {
  const { query, compare, version, key, update, projectId } = useDashboard();
  const [chosenPath, setPath] = useState("");
  const [detail, setDetail] = useState<{ page: string } | { event: EventRow } | null>(null);

  const summary = useQueryData("summary", () => dataSource.summary(query, compare === "off" ? "previous" : compare));
  const pages = useQueryData("pages", () => dataSource.pages(query));
  const events = useQueryData("events", () => dataSource.events(query));
  const clicks = useQueryData("clicks", () => dataSource.clicks(query));
  const search = useQueryData("site-search", () => dataSource.links(query, "search"));
  const outbound = useQueryData("outbound", () => dataSource.links(query, "outbound"));
  const downloads = useQueryData("downloads", () => dataSource.links(query, "download"));
  const scroll = useQueryData("scroll", () => dataSource.scrollDepth(query, query.filters.path));

  const paths = pages?.map((p) => p.path) ?? [];
  const path = paths.includes(chosenPath) ? chosenPath : (query.filters.path ?? paths[0] ?? "");
  const graph = useData(path ? `paths|${key}|${path}` : null, () => dataSource.pathGraph(query, path), version);
  // Layouts differ between phones and computers, so live positions are shown for one kind of device at a time.
  const [chosenDevice, setDevice] = useState("desktop");
  const device = query.filters.device ?? chosenDevice;
  const points = useData(
    path ? `clickmap|${key}|${path}|${device}` : null,
    () => dataSource.clickMap(LIVE ? { ...query, filters: { ...query.filters, device } } : query, path),
    version,
  );

  const pathChart = useMemo<ChartData | undefined>(() => {
    if (!graph) return pages && pages.length === 0 ? { columns: ["From", "To", "Sessions"], rows: [], option: baseOption } : undefined;
    return {
      columns: ["From", "To", "Views"],
      rows: graph.links.map((l) => [clean(l.source), clean(l.target), l.value]),
      option: (t) => ({
        ...baseOption(t),
        tooltip: {
          ...(baseOption(t).tooltip as object),
          formatter: (p: { dataType: string; data: { source?: string; target?: string }; name: string; value: number }) =>
            `${escapeHtml(p.dataType === "edge" ? `${clean(p.data.source!)} to ${clean(p.data.target!)}` : clean(p.name))}: <strong>${p.value}</strong>`,
        },
        series: [
          {
            type: "sankey",
            left: 4,
            right: 140,
            top: 8,
            bottom: 8,
            nodeGap: 10,
            nodeWidth: 10,
            draggable: false,
            data: graph.nodes,
            links: graph.links,
            label: { color: t["text-2"], fontSize: 11, formatter: (p: { name: string }) => clean(p.name) },
            itemStyle: { color: t.series, borderWidth: 0 },
            lineStyle: { color: t["text-3"], opacity: 0.18, curveness: 0.5 },
          },
        ],
      }),
    };
  }, [graph, pages]);

  const heatmap = useMemo<ChartData | undefined>(() => {
    if (!points) return pages && pages.length === 0 ? { columns: ["Element", "X", "Y"], rows: [], option: baseOption } : undefined;
    return {
      columns: ["Element", "X", "Y"],
      rows: points.map((p) => [p.name, p.x, p.y]),
      option: (t) => {
        // A schematic of the page stands in for a screenshot until the tracker can capture one.
        const block = (x1: number, y1: number, x2: number, y2: number) => [{ coord: [x1, y1], itemStyle: { color: t["surface-3"] } }, { coord: [x2, y2] }];
        // Live positions are measured against the real page, which has no schematic to match.
        const height = LIVE ? Math.max(1, ...points.map((p) => Math.max(p.pageHeight ?? 0, p.y))) : 1600;
        const outline = LIVE
          ? [block(0, 0, 1000, height)]
          : [block(40, 30, 960, 100), block(60, 150, 940, 520), block(60, 570, 340, 880), block(360, 570, 640, 880), block(660, 570, 940, 880), block(60, 940, 940, 1280), block(60, 1340, 940, 1560)];
        return {
          ...baseOption(t),
          grid: { left: 0, right: 0, top: 0, bottom: 0 },
          tooltip: { ...(baseOption(t).tooltip as object), formatter: (p: { data: [number, number, string] }) => escapeHtml(p.data[2]) },
          xAxis: { type: "value", min: 0, max: 1000, show: false },
          yAxis: { type: "value", min: 0, max: height, inverse: true, show: false },
          series: [
            {
              type: "scatter",
              data: points.map((p) => [p.x, p.y, p.name]),
              symbolSize: 8,
              itemStyle: { color: t["chart-2"], opacity: LIVE ? 0.45 : 0.18 },
              markArea: { silent: true, data: outline },
            },
          ],
        };
      },
    };
  }, [points, pages]);

  const scrollChart = useMemo(
    () => scroll && columnChart(scroll.map((s) => `${s.depth}%`), [{ name: "Share of pageviews", values: scroll.map((s) => Math.round(s.share * 1000) / 10) }], "Depth reached"),
    [scroll],
  );

  const picker = (
    <Select aria-label="Page" value={path} onChange={(e) => setPath(e.target.value)} className="max-w-56">
      {paths.map((p) => (
        <option key={p}>{p}</option>
      ))}
    </Select>
  );
  const linkColumns = (heading: string, from?: string) => [
    { header: heading, value: (r: { name: string }) => r.name },
    ...(from ? [{ header: from, value: (r: { detail: string }) => r.detail }] : []),
    { header: "Count", numeric: true, value: (r: { count: number }) => r.count },
    { header: "Sessions", numeric: true, value: (r: { sessions: number }) => r.sessions },
  ];

  return (
    <>
      <MetricStrip metrics={summary && (["pageviews", "pagesPerSession", "avgDuration", "bounceRate"] as const).map((id) => metricFrom(id, summary))} />
      <Panel id="pages" title="Pages" subtitle="Select a page for its detail">
        <DataTable
          label="Pages"
          rows={pages}
          rowKey={(r) => r.path}
          onSelect={(r) => setDetail({ page: r.path })}
          sortBy={1}
          columns={[
            { header: "Page", value: (r) => r.path },
            { header: "Views", numeric: true, value: (r) => r.views, cell: (r) => <Num value={r.views} /> },
            { header: "Visitors", numeric: true, value: (r) => r.visitors, cell: (r) => <Num value={r.visitors} /> },
            { header: "Avg. time", numeric: true, value: (r) => r.avgTime, cell: (r) => <Num value={r.avgTime} kind="duration" /> },
            { header: "Entrances", numeric: true, value: (r) => r.entrances, cell: (r) => <Num value={r.entrances} /> },
            { header: "Exits", numeric: true, value: (r) => r.exits, cell: (r) => <Num value={r.exits} /> },
            { header: "Bounce", numeric: true, value: (r) => r.bounceRate, cell: (r) => <Num value={r.bounceRate} kind="percent" /> },
          ]}
        />
      </Panel>
      <ChartPanel id="paths" title="Path exploration" subtitle="Where visitors came from and went next" data={pathChart} height={320} actions={picker} />
      <Panel id="site-search" title="Site search" subtitle={LIVE ? 'Terms sent with paddie.track("search", { term })' : "Terms sent by search events"}>
        <DataTable label="Site search terms" rows={search} rowKey={(r) => r.name} columns={[{ header: "Term", value: (r) => r.name }, { header: "Searches", numeric: true, value: (r) => r.count }, { header: "Sessions", numeric: true, value: (r) => r.sessions }]} />
      </Panel>
      <Panel id="events" title="Events" subtitle="Select an event for its trend">
        <DataTable
          label="Events"
          rows={events?.rows}
          rowKey={(r) => r.name}
          onSelect={(r) => setDetail({ event: r })}
          sortBy={2}
          columns={[
            { header: "Event", value: (r) => r.name },
            { header: "Type", value: (r) => r.kind.replace("_", " "), facet: true },
            { header: "Count", numeric: true, value: (r) => r.count, cell: (r) => <Num value={r.count} /> },
            { header: "Visitors", numeric: true, value: (r) => r.users, cell: (r) => <Num value={r.users} /> },
            { header: "Trend", numeric: true, value: (r) => r.series.at(-1) ?? 0, cell: (r) => <span className="inline-block w-24 align-middle"><Sparkline values={r.series} label={`${r.name} trend`} /></span> },
          ]}
        />
      </Panel>
      <section id="clicks" aria-label="Clicks and heatmap" className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <Panel title="Top clicked elements">
          <DataTable label="Clicked elements" rows={clicks} rowKey={(r) => `${r.name}${r.detail}`} pageSize={12} columns={[{ header: "Element", value: (r) => r.name }, { header: "Page", value: (r) => r.detail, facet: true }, { header: "Clicks", numeric: true, value: (r) => r.count }, { header: "Sessions", numeric: true, value: (r) => r.sessions }]} />
        </Panel>
        <ChartPanel
          title="Click heatmap"
          subtitle={LIVE ? "Click positions from the top of the page to the bottom" : "Click positions on a schematic of the page"}
          data={heatmap}
          height={460}
          actions={
            <>
              {LIVE && !query.filters.device && (
                <Segmented
                  label="Device"
                  value={chosenDevice}
                  onChange={setDevice}
                  options={["desktop", "mobile", "tablet"].map((v) => ({ value: v, label: v.charAt(0).toUpperCase() + v.slice(1) }))}
                />
              )}
              {picker}
            </>
          }
        />
      </section>
      <ChartPanel id="scroll" title="Scroll depth" subtitle={query.filters.path ? `Percent of views of ${query.filters.path}` : "Percent of pageviews reaching each depth"} data={scrollChart} height={220} />
      <section id="links" aria-label="Outbound links and downloads" className="grid gap-4 xl:grid-cols-2">
        <Panel title="Outbound links">
          <DataTable label="Outbound links" rows={outbound} rowKey={(r) => `${r.name}${r.detail}`} columns={linkColumns("Destination", "From page")} />
        </Panel>
        <Panel title="Downloads">
          <DataTable label="Downloads" rows={downloads} rowKey={(r) => `${r.name}${r.detail}`} columns={linkColumns("File", "From page")} />
        </Panel>
      </section>

      <Modal
        variant="drawer"
        open={detail !== null}
        onOpenChange={(open) => !open && setDetail(null)}
        title={detail ? ("page" in detail ? detail.page : detail.event.name) : ""}
        description={detail && "page" in detail ? "Page detail" : "Event detail"}
      >
        {detail && "page" in detail && (
          <PageDetail
            path={detail.page}
            projectId={projectId}
            onFilter={() => {
              update({ filters: { ...query.filters, path: detail.page } });
              setDetail(null);
            }}
          />
        )}
        {detail && "event" in detail && events && <EventDetail event={detail.event} starts={events.starts} granularity={events.granularity} />}
      </Modal>
    </>
  );
}

function PageDetail({ path, onFilter }: { path: string; projectId: string; onFilter: () => void }) {
  const { query, key, version, timezone } = useDashboard();
  const filtered = { ...query, filters: { ...query.filters, path } };
  const summary = useData(`page-summary|${key}|${path}`, () => dataSource.summary(filtered, "previous"), version);
  const scroll = useData(`page-scroll|${key}|${path}`, () => dataSource.scrollDepth(filtered, path), version);
  const chart = useMemo(
    () => summary && trendChart({ starts: summary.starts, granularity: summary.granularity, timezone, name: "Sessions", values: summary.series.map((t) => t.sessions) }),
    [summary, timezone],
  );
  return (
    <div className="flex flex-col gap-3">
      <MetricStrip count={2} metrics={summary && [metricFrom("sessions", summary), metricFrom(LIVE ? "pagesPerSession" : "conversionRate", summary)]} />
      <ChartPanel title="Sessions that viewed this page" data={chart} height={180} />
      <Panel title="Scroll depth">
        {!scroll ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <ul className="divide-y divide-border">
            {scroll.map((s) => (
              <li key={s.depth} className="flex justify-between py-1.5">
                <span className="text-text-2">Reached {s.depth}%</span>
                <span className="num">{formatPercent(s.share)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Button onClick={onFilter}>Filter the dashboard to this page</Button>
    </div>
  );
}

function EventDetail({ event, starts, granularity }: { event: EventRow; starts: number[]; granularity: Parameters<typeof formatBucket>[1] }) {
  const { timezone } = useDashboard();
  const chart = useMemo(() => trendChart({ starts, granularity, timezone, name: "Occurrences", values: event.series }), [event, starts, granularity, timezone]);
  return (
    <div className="flex flex-col gap-3">
      <MetricStrip count={2} metrics={[{ label: "Count", value: event.count, kind: "count" }, { label: "Visitors", value: event.users, kind: "count" }]} />
      <ChartPanel title="Occurrences over time" data={chart} height={200} />
    </div>
  );
}
