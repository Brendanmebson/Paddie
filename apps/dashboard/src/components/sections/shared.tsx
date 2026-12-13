"use client";

import type { BreakdownRow } from "@/data/source";
import { change } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { BarCell, DataTable, type Column } from "../data/data-table";
import { Delta, Num } from "../data/num";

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
    { header: heading, value: (r) => r.key },
    { header: "Sessions", numeric: true, value: (r) => r.totals.sessions, cell: (r) => <BarCell share={r.totals.sessions / max}><Num value={r.totals.sessions} /></BarCell> },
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
    { header: "Conv. rate", numeric: true, value: (r) => r.totals.conversionRate, cell: (r) => <Num value={r.totals.conversionRate} kind="percent" /> },
  ];
  return <DataTable label={label} rows={rows} columns={columns} rowKey={(r) => r.key} onSelect={onSelect && ((r) => onSelect(r.key))} pageSize={pageSize} sortBy={1} />;
}

