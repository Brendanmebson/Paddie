"use client";

import { dataSource } from "@/data";
import { DAY, startOfDay } from "./dates";
import { formatValue, METRICS } from "./format";
import { LIVE } from "@/lib/supabase/env";
import { useDashboard } from "./state";
import { useData } from "./use-data";

export type TriggeredAlert = { id: string; text: string };

/** Alert rules checked against yesterday, the last complete day. */
export function useRecentAlerts(): TriggeredAlert[] | undefined {
  const { projectId, timezone, currency, version } = useDashboard();
  return useData(
    // Alerts arrive in Phase 7.
    projectId && !LIVE ? `triggered|${projectId}` : null,
    async () => {
      const to = startOfDay(Date.now(), timezone);
      const [rules, summary] = await Promise.all([
        dataSource.list("alerts", projectId),
        dataSource.summary({ projectId, from: startOfDay(to - DAY / 2, timezone), to, filters: {} }, "off"),
      ]);
      // A project with no traffic has no data yet, not a drop in traffic.
      if (projectId === "all" || summary.totals.sessions === 0) return [];
      return rules
        .filter((r) => r.enabled && (r.comparator === "above" ? summary.totals[r.metric] > r.threshold : summary.totals[r.metric] < r.threshold))
        .map((r) => {
          const meta = METRICS[r.metric];
          const show = (v: number) => formatValue(v, meta.kind, currency);
          return { id: r.id, text: `${meta.label} was ${show(summary.totals[r.metric])}, ${r.comparator} ${show(r.threshold)}` };
        });
    },
    version,
  );
}
