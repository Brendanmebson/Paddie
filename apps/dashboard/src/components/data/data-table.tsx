"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Inbox, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { downloadFile, fileSlug, toCsv } from "@/lib/csv";
import { Button } from "../ui/button";
import { Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { EmptyState, Skeleton } from "../ui/panel";

export type Column<Row> = {
  header: string;
  /** Used for sorting, filtering and CSV export. */
  value: (row: Row) => string | number;
  cell?: (row: Row) => ReactNode;
  numeric?: boolean;
  /** Offers this column's values as a drop-down filter. */
  facet?: boolean;
  /** Buttons rather than data: not sortable and left out of CSV export. */
  actions?: boolean;
};

type Props<Row> = {
  label: string;
  rows: Row[] | undefined;
  columns: Column<Row>[];
  rowKey: (row: Row) => string;
  onSelect?: (row: Row) => void;
  pageSize?: number;
  /** Index of the column sorted on first render; keeps source order when omitted. */
  sortBy?: number;
  searchable?: boolean;
  empty?: ReactNode;
};

export function DataTable<Row>({ label, rows, columns, rowKey, onSelect, pageSize = 8, sortBy, searchable = true, empty }: Props<Row>) {
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(
    sortBy === undefined ? null : { column: sortBy, descending: Boolean(columns[sortBy]?.numeric) },
  );
  const [text, setText] = useState("");
  const [facets, setFacets] = useState<Record<number, string>>({});
  const [page, setPage] = useState(0);

  if (!rows) {
    return (
      <div aria-busy="true" aria-label={`Loading ${label}`} className="flex flex-col gap-2 py-1">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-6 w-full" />
        ))}
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      empty ?? (
        <EmptyState icon={Inbox} title="Nothing recorded yet">
          No rows match this date range and filters. Try a longer range or remove a filter.
        </EmptyState>
      )
    );
  }

  const needle = text.trim().toLowerCase();
  let shown = rows.filter(
    (row) =>
      (!needle || columns.some((c) => !c.numeric && String(c.value(row)).toLowerCase().includes(needle))) &&
      Object.entries(facets).every(([i, v]) => !v || String(columns[Number(i)]!.value(row)) === v),
  );
  if (sort) {
    const column = columns[sort.column]!;
    shown = [...shown].sort((a, b) => {
      const x = column.value(a);
      const y = column.value(b);
      const order = typeof x === "number" && typeof y === "number" ? (Number.isNaN(x) ? -1 : Number.isNaN(y) ? 1 : x - y) : String(x).localeCompare(String(y));
      return sort.descending ? -order : order;
    });
  }
  const exported = columns.filter((c) => !c.actions);
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visible = shown.slice(current * pageSize, (current + 1) * pageSize);

  return (
    <div className="flex flex-col gap-2">
      {searchable && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-40 flex-1 sm:max-w-64">
            <Icon icon={Search} className="pointer-events-none absolute left-2 top-2 text-text-3" />
            <Input
              type="search"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setPage(0);
              }}
              placeholder="Filter rows"
              aria-label={`Filter ${label}`}
              className="pl-8"
            />
          </div>
          {columns.map(
            (column, i) =>
              column.facet && (
                <Select
                  key={column.header}
                  aria-label={`Filter ${label} by ${column.header}`}
                  value={facets[i] ?? ""}
                  onChange={(e) => {
                    setFacets({ ...facets, [i]: e.target.value });
                    setPage(0);
                  }}
                >
                  <option value="">{column.header}: all</option>
                  {[...new Set(rows.map((r) => String(column.value(r))))].sort().map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </Select>
              ),
          )}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            aria-label={`Export ${label} as CSV`}
            onClick={() =>
              downloadFile(`${fileSlug(label)}.csv`, toCsv(exported.map((c) => c.header), shown.map((r) => exported.map((c) => c.value(r)))), "text/csv")
            }
          >
            <Icon icon={Download} />
            CSV
          </Button>
        </div>
      )}
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={`${label} table`}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              {columns.map((column, i) => {
                const active = sort?.column === i;
                return (
                  <th
                    key={column.header}
                    scope="col"
                    aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}
                    className={cn("px-2 py-1 align-bottom first:pl-0 last:pr-0", column.numeric ? "text-right" : "text-left")}
                  >
                    {column.actions ? (
                      <span className="sr-only">{column.header}</span>
                    ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSort({ column: i, descending: active ? !sort.descending : Boolean(column.numeric) });
                        setPage(0);
                      }}
                      className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-sm text-xs font-medium hover:text-text", active ? "text-text" : "text-text-3", column.numeric && "flex-row-reverse")}
                    >
                      {column.header}
                      <Icon icon={active ? (sort.descending ? ArrowDown : ArrowUp) : ArrowUpDown} className={active ? "" : "opacity-50"} />
                    </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onSelect && (() => onSelect(row))}
                className={cn("border-b border-border last:border-0", onSelect && "cursor-pointer hover:bg-surface-2")}
              >
                {columns.map((column, i) => {
                  const content = column.cell ? column.cell(row) : column.value(row);
                  return (
                    <td key={column.header} className={cn("px-2 py-1.5 first:pl-0 last:pr-0", column.numeric ? "whitespace-nowrap text-right" : "max-w-72 truncate")}>
                      {onSelect && i === 0 ? (
                        <button type="button" className="max-w-full truncate text-left font-medium hover:underline">
                          {content}
                        </button>
                      ) : (
                        content
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="py-6 text-center text-text-3">
                  No rows match the filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {(pages > 1 || shown.length !== rows.length) && (
        <div className="flex items-center justify-between text-xs text-text-3">
          <span className="num" aria-live="polite">
            {shown.length === 0 ? "0 rows" : `${current * pageSize + 1} to ${current * pageSize + visible.length} of ${shown.length}`}
          </span>
          <span className="flex items-center gap-1">
            <Button variant="ghost" size="icon" aria-label={`Previous page of ${label}`} disabled={current === 0} onClick={() => setPage(current - 1)}>
              <Icon icon={ChevronLeft} />
            </Button>
            <span className="num">
              {current + 1} / {pages}
            </span>
            <Button variant="ghost" size="icon" aria-label={`Next page of ${label}`} disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
              <Icon icon={ChevronRight} />
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

/** A value with a proportional bar behind it, so a ranked column reads as a chart. */
export function BarCell({ share, children }: { share: number; children: ReactNode }) {
  return (
    <span className="relative inline-flex min-w-24 justify-end px-1">
      <span aria-hidden className="absolute inset-y-0 right-0 rounded-sm bg-(--series)/20" style={{ width: `${Math.max(2, share * 100)}%` }} />
      <span className="num relative">{children}</span>
    </span>
  );
}
