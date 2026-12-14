"use client";

import { dataSource } from "@/data";
import type { Delivery } from "@/data/types";
import { LIVE } from "@/lib/supabase/env";
import { DAY, formatDate, startOfDay } from "./dates";
import { formatValue, METRICS } from "./format";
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
        const raised = (await dataSource.deliveries(projectId)).filter((d) => d.kind === "alert").slice(0, 5);
        return raised.map(({ id, at, payload: p }: Delivery) => ({
          id,
          text: `${formatDate(at, timezone)}: ${line(p.metric!, p.value!, p.comparator!, p.threshold!)}`,
        }));
      }
      const to = startOfDay(Date.now(), timezone);
      const [rules, summary] = await Promise.all([
        dataSource.list("alerts", projectId),
        dataSource.summary({ projectId, from: startOfDay(to - DAY / 2, timezone), to, filters: {} }, "off"),
      ]);
      // A project with no traffic has no data yet, not a drop in traffic.
      if (projectId === "all" || summary.totals.sessions === 0) return [];
      return rules
        .filter((r) => r.enabled && (r.comparator === "above" ? summary.totals[r.metric] > r.threshold : summary.totals[r.metric] < r.threshold))
        .map((r) => ({ id: r.id, text: line(r.metric, summary.totals[r.metric], r.comparator, r.threshold) }));
    },
    version,
  );
}
