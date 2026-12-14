"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatDuration, formatPercent } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { ChartPanel, type ChartData } from "../data/chart-panel";
import { baseOption, categoryAxis } from "../data/echart";
import { MetricStrip, metricFrom, type Metric } from "../data/metric-strip";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { Badge, Panel, Skeleton } from "../ui/panel";
import { columnChart, rankChart } from "./charts";
import { useQueryData } from "./shared";

export function Audience() {
  const { query, compare, timezone } = useDashboard();
  const summary = useQueryData("summary", () => dataSource.summary(query, compare === "off" ? "previous" : compare));
  const audience = useQueryData("audience", () => dataSource.audience(query));
  const retention = useQueryData("retention", () => dataSource.retention(query));
  const journeys = useQueryData("journeys", () => dataSource.journeys(query));
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(8);

  const mix = useMemo(
    () => audience && rankChart("Visitor type", "Visitors", [{ label: "First visit only", value: audience.firstTimeOnly }, { label: "Came back", value: audience.returningVisitors }]),
    [audience],
  );
  const durations = useMemo(
    () => audience && columnChart(audience.durationBuckets.map((b) => b.label), [{ name: "Sessions", values: audience.durationBuckets.map((b) => b.sessions) }], "Session length"),
    [audience],
  );
  const frequency = useMemo(
    () => audience && columnChart(audience.frequency.map((b) => b.label), [{ name: "Visitors", values: audience.frequency.map((b) => b.visitors) }], "Sessions per visitor"),
    [audience],
  );

  const cohortChart = useMemo<ChartData | undefined>(() => {
    if (!retention) return undefined;
    const labels = retention.cohorts.map((c) => `${formatDate(c.start, timezone).replace(/, \d{4}$/, "")} (${c.size})`);
    const weeks = retention.cohorts[0]?.weeks.map((_, i) => `Week ${i}`) ?? [];
    const cells = retention.cohorts.flatMap((c, row) => c.weeks.flatMap((share, col) => (share === null ? [] : [[col, row, Math.round(share * 1000) / 10]])));
    return {
      columns: ["Cohort", ...weeks],
      rows: cells.length ? retention.cohorts.map((c, i) => [labels[i]!, ...c.weeks.map((w) => (w === null ? null : formatPercent(w)))]) : [],
      option: (t) => ({
        ...baseOption(t),
        grid: { left: 4, right: 4, top: 4, bottom: 4, containLabel: true },
        tooltip: { ...(baseOption(t).tooltip as object), formatter: (p: { data: number[] }) => `${labels[p.data[1]!]}, week ${p.data[0]}: <strong>${p.data[2]}%</strong>` },
        xAxis: { ...categoryAxis(t, weeks), position: "top", axisLine: { show: false } },
        yAxis: { ...categoryAxis(t, labels), inverse: true, axisLine: { show: false } },
        // Week 0 is always 100%, so the scale is set by the weeks after it.
        visualMap: { show: false, min: 0, max: 20, dimension: 2, inRange: { color: [t["surface-2"], t.series] } },
        series: [
          {
            type: "heatmap",
            data: cells.map((c) => ({
              value: c,
              label: { color: (c[2] as number) > 12 ? t.surface : t.text },
            })),
            label: { show: true, fontSize: 11, formatter: (p: { value: number[] }) => `${Math.round(p.value[2]!)}%` },
            itemStyle: { borderColor: t.surface, borderWidth: 2, borderRadius: 3 },
          },
        ],
      }),
    };
  }, [retention, timezone]);

  const days: Metric[] | undefined =
    retention && ([["Day 1 retention", retention.day1], ["Day 7 retention", retention.day7], ["Day 30 retention", retention.day30]] as const).map(([label, value]) => ({ label, value: value ?? Number.NaN, kind: "percent" }));

  return (
    <>
      <section id="visitors" aria-label="Visitors" className="flex flex-col gap-4">
        {audience?.identified === false && (
          <p role="note" className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-2">
            Returning visitors are not recognised yet, so every session counts as a new visitor and retention cannot be measured. To turn it on, add{" "}
            <code className="font-mono text-xs">data-returning-users=&quot;true&quot;</code> to the tracker script. It stores a random id in the visitor&apos;s browser, so mention it in your privacy notice.
          </p>
        )}
        <MetricStrip metrics={summary && (["users", "newUsers", "sessions", "avgDuration"] as const).map((id) => metricFrom(id, summary))} />
        <ChartPanel title="First-time and returning visitors" data={mix} height={120} />
      </section>
      <section id="engagement" aria-label="Engagement" className="grid gap-4 xl:grid-cols-2">
        <ChartPanel title="Session duration" data={durations} />
        <ChartPanel title="Sessions per visitor" data={frequency} />
      </section>
      <section id="retention" aria-label="Retention" className="flex flex-col gap-4">
        <MetricStrip count={3} metrics={days} />
        <ChartPanel title="Weekly retention cohorts" subtitle="Last 8 weeks, by week of first visit (cohort size)" data={cohortChart} height={320} />
      </section>
      <Panel id="journeys" title="Visitor timeline" subtitle="Recent multi-page sessions. Visitors are random ids with no personal details.">
        {!journeys ? (
          <Skeleton className="h-64 w-full" />
        ) : journeys.length === 0 ? (
          <p className="py-4 text-sm text-text-3">No multi-page sessions in this range.</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {journeys.slice(0, shown).map((s) => {
                const expanded = open === s.id;
                return (
                  <li key={s.id}>
                    <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : s.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left hover:bg-surface-2">
                      <Icon icon={expanded ? ChevronDown : ChevronRight} className="text-text-3" />
                      <span className="font-mono text-xs">{s.visitorId.replace(/^v_[^_]+_/, "v-")}</span>
                      <Badge tone={s.isNew ? "neutral" : "accent"}>{s.isNew ? "New" : "Returning"}</Badge>
                      <span className="text-xs text-text-3">
                        {s.country} · {s.device} · {s.channel}
                      </span>
                      <span className="num ml-auto text-xs text-text-3">
                        {s.pages.length} pages · {formatDuration(s.duration)} · {formatDateTime(s.start, timezone)}
                      </span>
                    </button>
                    {expanded && (
                      <ol className="mb-3 ml-2 border-l border-border pl-4">
                        {[
                          ...s.pages.map((p) => ({ at: p.at, text: p.path, extra: formatDuration(p.seconds) })),
                          ...s.events.map((e) => ({ at: e.at, text: e.kind === "click" ? `Clicked ${e.name}` : e.name, extra: "" })),
                        ]
                          .sort((a, b) => a.at - b.at)
                          .map((step, i) => (
                            <li key={i} className="flex gap-3 py-1 text-sm">
                              <span className="num w-24 shrink-0 text-xs text-text-3">{formatDateTime(step.at, timezone)}</span>
                              <span className="truncate">{step.text}</span>
                              <span className="num ml-auto text-xs text-text-3">{step.extra}</span>
                            </li>
                          ))}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ul>
            {shown < journeys.length && (
              <Button size="sm" className="mt-2" onClick={() => setShown(shown + 8)}>
                Show more sessions
              </Button>
            )}
          </>
        )}
      </Panel>
    </>
  );
}
