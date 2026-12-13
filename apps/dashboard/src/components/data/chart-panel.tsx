"use client";

import { ChartLine, Download, Image as ImageIcon, Table2 } from "lucide-react";
import type { ECharts, EChartsCoreOption } from "echarts/core";
import { useRef, useState, type ReactNode } from "react";
import { downloadFile, downloadUrl, fileSlug, toCsv, type Cell } from "@/lib/csv";
import { useDashboard } from "@/lib/state";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { Panel, Skeleton } from "../ui/panel";
import { EChart, type Tokens } from "./echart";

export type ChartData = {
  option: (tokens: Tokens) => EChartsCoreOption;
  columns: string[];
  rows: Cell[][];
  legend?: { label: string; color: string; dashed?: boolean }[];
  /** Numbered annotations, matching the markers on the chart. */
  notes?: string[];
};

export function ChartPanel({
  id,
  title,
  data,
  height = 260,
  subtitle,
  actions,
  footer,
  className,
}: {
  id?: string;
  title: string;
  /** Undefined while loading. */
  data: ChartData | undefined;
  height?: number;
  subtitle?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const { rangeLabel } = useDashboard();
  const range = subtitle ?? rangeLabel;
  const [table, setTable] = useState(false);
  const chart = useRef<ECharts | null>(null);
  const empty = data && data.rows.length === 0;

  const exportPng = () => {
    if (!chart.current) return;
    const surface = getComputedStyle(document.documentElement);
    const source = new window.Image();
    source.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = source.width + 48;
      const notes = data?.notes ?? [];
      canvas.height = source.height + 136 + notes.length * 32;
      const context = canvas.getContext("2d")!;
      context.fillStyle = surface.getPropertyValue("--surface").trim();
      context.fillRect(0, 0, canvas.width, canvas.height);
      const font = getComputedStyle(document.body).fontFamily;
      context.fillStyle = surface.getPropertyValue("--text").trim();
      context.font = `600 28px ${font}`;
      context.fillText(title, 24, 48);
      context.fillStyle = surface.getPropertyValue("--text-3").trim();
      context.font = `22px ${font}`;
      context.fillText(range, 24, 84);
      context.drawImage(source, 24, 112);
      notes.forEach((note, i) => context.fillText(note, 24, source.height + 144 + i * 32));
      downloadUrl(`${fileSlug(title)}.png`, canvas.toDataURL("image/png"));
    };
    source.src = chart.current.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: surface.getPropertyValue("--surface").trim() });
  };

  return (
    <Panel
      id={id}
      title={title}
      subtitle={range}
      className={className}
      actions={
        <>
          {actions}
          <Button
            variant="ghost"
            size="icon"
            aria-pressed={table}
            aria-label={table ? `Show ${title} as a chart` : `Show ${title} as a table`}
            title={table ? "Show chart" : "Show table"}
            onClick={() => setTable(!table)}
          >
            <Icon icon={table ? ChartLine : Table2} />
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Export ${title} as PNG`} title="Export PNG" disabled={!data || empty} onClick={exportPng}>
            <Icon icon={ImageIcon} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Export ${title} as CSV`}
            title="Export CSV"
            disabled={!data || empty}
            onClick={() => data && downloadFile(`${fileSlug(title)}.csv`, toCsv(data.columns, data.rows), "text/csv")}
          >
            <Icon icon={Download} />
          </Button>
        </>
      }
    >
      {!data ? (
        <div aria-busy="true" aria-label={`Loading ${title}`} style={{ height }}>
          <Skeleton className="size-full" />
        </div>
      ) : empty ? (
        <div style={{ height }} className="flex items-center justify-center text-sm text-text-3">
          No data in this range. Try a longer date range or remove filters.
        </div>
      ) : (
        <>
          {data.legend && !table && (
            <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-2">
              {data.legend.map((item) => (
                <li key={item.label} className="flex items-center gap-1.5">
                  <span aria-hidden className="w-3 border-t-2" style={{ borderColor: item.color, borderStyle: item.dashed ? "dashed" : "solid" }} />
                  {item.label}
                </li>
              ))}
            </ul>
          )}
          <div className="relative">
            {/* The chart stays mounted behind the table so PNG export always has something to draw. */}
            <div className={table ? "invisible" : undefined} aria-hidden={table}>
              <EChart option={data.option} height={height} chartRef={chart} label={`${title}, ${range}. Use the table view for exact values.`} />
            </div>
            {table && (
              <div className="absolute inset-0 overflow-auto rounded-md border border-border [transform:translateZ(0)]" tabIndex={0} role="region" aria-label={`${title} data`}>
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-surface-2">
                    <tr>
                      {data.columns.map((c, i) => (
                        <th key={c} scope="col" className={`px-3 py-1.5 text-xs font-medium text-text-3 ${i ? "text-right" : "text-left"}`}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row, r) => (
                      <tr key={r} className="border-t border-border">
                        {row.map((cell, i) => (
                          <td key={i} className={`px-3 py-1.5 ${i ? "text-right" : "text-left"}`}>
                            {typeof cell === "number" ? (Number.isFinite(cell) ? cell.toLocaleString("en-US", { maximumFractionDigits: 3 }) : "-") : (cell ?? "-")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {data.notes && data.notes.length > 0 && !table && (
            <ul className="num mt-1 flex flex-wrap gap-x-4 text-xs text-text-3" aria-label="Annotations">
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          {footer}
        </>
      )}
    </Panel>
  );
}
