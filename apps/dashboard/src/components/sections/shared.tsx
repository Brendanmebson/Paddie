"use client";

import type { BreakdownRow } from "@/data/source";
import { categoryHue, hueVar, seriesStyle } from "@/lib/colors";
import { change } from "@/lib/format";
import { logoFor } from "@/lib/logos";
import { LIVE } from "@/lib/supabase/env";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { BarCell, DataTable, type Column } from "../data/data-table";
import { Delta, Num } from "../data/num";
import { SiteIcon } from "../data/site-icon";

/** Columns where every name gets a tile, so those without a logo still line up. */
const MARKED = new Set(["Referrer", "Browser", "Operating system"]);

/** Data for the current project, range and filters. */
export function useQueryData<T>(name: string, load: () => Promise<T>): T | undefined {
  const { key, version, projectId } = useDashboard();
  return useData(projectId ? `${name}|${key}` : null, load, version);
}

export function BreakdownTable({
  label,
  heading,
  rows,
  onSelect,
  pageSize,
  compact,
}: {
  label: string;
  heading: string;
  rows: BreakdownRow[] | undefined;
  onSelect?: (key: string) => void;
  pageSize?: number;
  compact?: boolean;
}) {
  const { compare } = useDashboard();
  const max = Math.max(1, ...(rows ?? []).map((r) => r.totals.sessions));
  const columns: Column<BreakdownRow>[] = [
    {
      header: heading,
      value: (r) => r.key,
      cell: (r) => {
        const logo = logoFor(r.key);
        if (logo || MARKED.has(heading)) {
          return (
            <span className="inline-flex items-center gap-2">
              <SiteIcon src={logo && `/logo/${logo}`} name={r.key} color="var(--solid-neutral)" />
              {r.key}
            </span>
          );
        }
        const hue = categoryHue(r.key);
        if (hue === undefined) return r.key;
        return (
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: hueVar(hue) }} />
            {r.key}
          </span>
        );
      },
    },
    { header: "Sessions", numeric: true, value: (r) => r.totals.sessions, cell: (r) => <span style={seriesStyle(categoryHue(r.key))}><BarCell share={r.totals.sessions / max}><Num value={r.totals.sessions} /></BarCell></span> },
    ...(compare !== "off"
      ? [
          {
            header: "Change",
            numeric: true,
            value: (r: BreakdownRow) => change(r.totals.sessions, r.previous?.sessions) ?? Number.NaN,
            cell: (r: BreakdownRow) => <Delta ratio={change(r.totals.sessions, r.previous?.sessions)} />,
          },
        ]
      : []),
    ...(compact ? [] : [{ header: "Visitors", numeric: true, value: (r: BreakdownRow) => r.totals.users, cell: (r: BreakdownRow) => <Num value={r.totals.users} /> }]),
    { header: "Bounce", numeric: true, value: (r) => r.totals.bounceRate, cell: (r) => <Num value={r.totals.bounceRate} kind="percent" /> },
    ...(LIVE ? [] : [{ header: "Conv. rate", numeric: true, value: (r: BreakdownRow) => r.totals.conversionRate, cell: (r: BreakdownRow) => <Num value={r.totals.conversionRate} kind="percent" /> }]),
  ];
  return <DataTable label={label} rows={rows} columns={columns} rowKey={(r) => r.key} onSelect={onSelect && ((r) => onSelect(r.key))} pageSize={pageSize} sortBy={1} />;
}

