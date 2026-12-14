"use client";

import { dataSource } from "@/data";
import type { Delivery } from "@/data/types";
import { LIVE } from "@/lib/supabase/env";
import { DAY, formatDate, startOfDay } from "./dates";
import { formatValue, isEventMetric, METRICS } from "./format";
import { useDashboard } from "./state";
import { useData } from "./use-data";

export type TriggeredAlert = { id: string; text: string };

/**
 * Alerts to show on screen. On real data, the ones the scheduler raised lately. In the demo, the rules
 * checked against yesterday, the last complete day.
 */
export function useRecentAlerts(): TriggeredAlert[] | undefined {
  const { projectId, timezone, currency, version } = useDashboard();
  return useData(
    projectId ? `triggered|${projectId}` : null,
    async () => {
      const line = (metric: keyof typeof METRICS, value: number, comparator: string, threshold: number) => {
        const show = (v: number) => formatValue(v, METRICS[metric].kind, currency);
        return `${METRICS[metric].label} was ${show(value)}, ${comparator} ${show(threshold)}`;
      };
      if (LIVE) {
        const raised = (await dataSource.deliveries(projectId)).filter((d) => d.kind !== "report").slice(0, 5);
        const said = ({ kind, payload: p }: Delivery) => {
          if (kind === "deploy") return `Deploy failed: ${p.branch || "a build"}${p.commit ? ` at ${p.commit}` : ""}`;
          if (kind === "uptime") return p.state === "down" ? `${p.url} went down` : `${p.url} came back after ${p.minutes} min`;
          return line(p.metric!, p.value!, p.comparator!, p.threshold!);
        };
        return raised.map((d) => ({ id: d.id, text: `${formatDate(d.at, timezone)}: ${said(d)}` }));
      }
      const to = startOfDay(Date.now(), timezone);
      const [rules, summary] = await Promise.all([
        dataSource.list("alerts", projectId),
        dataSource.summary({ projectId, from: startOfDay(to - DAY / 2, timezone), to, filters: {} }, "off"),
      ]);
      // A project with no traffic has no data yet, not a drop in traffic.
      if (projectId === "all" || summary.totals.sessions === 0) return [];
      return rules.flatMap(({ id, enabled, metric, comparator, threshold }) => {
        if (!enabled || isEventMetric(metric)) return [];
        const value = summary.totals[metric];
        const crossed = comparator === "above" ? value > threshold : value < threshold;
        return crossed ? [{ id, text: line(metric, value, comparator, threshold) }] : [];
      });
    },
    version,
  );
}
