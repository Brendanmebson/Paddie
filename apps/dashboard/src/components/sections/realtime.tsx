"use client";

import { Activity } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { dataSource } from "@/data";
import { formatBucket } from "@/lib/dates";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { Num } from "../data/num";
import { Button } from "../ui/button";
import { Badge, EmptyState, Panel, Skeleton } from "../ui/panel";
import { columnChart } from "./charts";

export function Realtime() {
  const { projectId, timezone, version } = useDashboard();
  const [tick, setTick] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setTick((t) => t + 1), 5_000);
    return () => clearInterval(timer);
  }, [paused]);
  const data = useData(`realtime|${projectId}`, () => dataSource.realtime(projectId), version + tick);
  const chart = useMemo(
    () => data && columnChart(data.perMinute.map((m) => formatBucket(m.at, "hour", timezone)), [{ name: "Pageviews", values: data.perMinute.map((m) => m.pageviews) }], "Minute"),
    [data, timezone],
  );
  const clock = useMemo(() => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: timezone }), [timezone]);

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Panel title="Active now" subtitle="Visitors in the last 5 minutes" actions={<Button size="sm" variant="ghost" aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? "Resume" : "Pause"}</Button>}>
          {!data ? (
            <Skeleton className="h-16 w-24" />
          ) : (
            <>
              <p className="text-[3rem] font-semibold leading-none tracking-tight" data-testid="active-now">
                <Num value={data.activeNow} />
              </p>
              <p className="mt-4 text-xs text-text-3">Countries, last 30 minutes</p>
              <ul className="divide-y divide-border">
                {data.countries.slice(0, 5).map((c) => (
                  <li key={c.name} className="flex justify-between py-1.5 text-sm">
                    <span className="text-text-2">{c.name}</span>
                    <span className="num">{c.visitors}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
        <ChartPanel title="Pageviews per minute" subtitle="Last 30 minutes" data={chart} height={220} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Pages" subtitle="Last 30 minutes">
          <DataTable
            label="Live pages"
            rows={data?.pages}
            rowKey={(r) => r.path}
            searchable={false}
            columns={[
              { header: "Page", value: (r) => r.path },
              { header: "Views", numeric: true, value: (r) => r.views },
              { header: "Visitors", numeric: true, value: (r) => r.visitors },
            ]}
          />
        </Panel>
        <Panel title="Events" subtitle="Last 30 minutes">
          <DataTable
            label="Live events"
            rows={data?.events}
            rowKey={(r) => r.name}
            searchable={false}
            columns={[
              { header: "Event", value: (r) => r.name },
              { header: "Count", numeric: true, value: (r) => r.count },
            ]}
          />
        </Panel>
      </div>
      <Panel title="Live feed" subtitle="Newest first">
        {!data ? (
          <Skeleton className="h-64 w-full" />
        ) : data.feed.length === 0 ? (
          <EmptyState icon={Activity} title="Quiet for now">
            No events in the last 30 minutes. New ones appear here without reloading.
          </EmptyState>
        ) : (
          <ol className="max-h-96 divide-y divide-border overflow-y-auto" tabIndex={0} aria-label="Live event feed">
            {data.feed.map((item) => (
              <li key={item.id} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 py-1.5 text-sm sm:grid-cols-[4.5rem_12rem_1fr_auto]">
                <time className="num text-xs text-text-3">{clock.format(item.at)}</time>
                <span className="truncate">
                  <Badge tone={item.type === "error" ? "negative" : item.type === "custom" ? "accent" : "neutral"}>{item.name}</Badge>
                </span>
                <span className="hidden truncate text-text-2 sm:block">{item.path}</span>
                <span className="text-right text-xs text-text-3">
                  {item.country} · {item.device}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </>
  );
}
