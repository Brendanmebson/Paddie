import type { BreakdownRow } from "@/data/source";
import type { Annotation } from "@/data/types";
import { categoryHue } from "@/lib/colors";
import { bucketIndex } from "@/lib/aggregate";
import { dayKey, formatBucket, isPartial, type Granularity } from "@/lib/dates";
import { formatValue, type ValueKind } from "@/lib/format";
import type { ChartData } from "../data/chart-panel";
import { baseOption, categoryAxis, escapeHtml, valueAxis } from "../data/echart";

type TrendInput = {
  starts: number[];
  granularity: Granularity;
  timezone: string;
  name: string;
  values: number[];
  previous?: number[] | null;
  previousName?: string;
  kind?: ValueKind;
  currency?: string;
  annotations?: Annotation[];
  thresholds?: { good: number; poor: number };
};

const finite = (v: number) => (Number.isFinite(v) ? v : null);

/** One series over time, with the comparison period as a dashed grey line. */
export function trendChart(input: TrendInput): ChartData {
  const { starts, granularity, timezone, name, values, previous, kind = "count", currency, annotations = [], thresholds } = input;
  const labels = starts.map((s) => formatBucket(s, granularity, timezone));
  const show = (v: number) => formatValue(v, kind, currency);
  const previousName = input.previousName ?? "Comparison period";

  const marks =
    granularity === "hour"
      ? []
      : annotations.flatMap((a) => {
          const at = starts.findIndex((s) => dayKey(s, timezone) === a.date);
          const index = at >= 0 || granularity === "day" ? at : bucketIndex(starts, Date.parse(`${a.date}T12:00:00Z`));
          return index >= 0 ? [{ index, text: a.text }] : [];
        }).sort((a, b) => a.index - b.index);
  const partial = isPartial(starts);
  const last = values.length - 1;

  return {
    columns: ["Period", name, ...(previous ? [previousName] : []), ...(marks.length ? ["Annotation"] : [])],
    rows: labels.map((label, i) => [
      partial && i === last ? `${label} (in progress)` : label,
      values[i] ?? null,
      ...(previous ? [previous[i] ?? null] : []),
      ...(marks.length ? [marks.filter((m) => m.index === i).map((m) => m.text).join("; ")] : []),
    ]),
    legend: previous
      ? [
          { label: name, color: "var(--series)" },
          { label: previousName, color: "var(--compare)", dashed: true },
        ]
      : undefined,
    notes: marks.map((m, i) => `${i + 1}. ${labels[m.index]}: ${m.text}`),
    option: (t) => ({
      ...baseOption(t),
      grid: { left: 4, right: 12, top: marks.length ? 22 : 12, bottom: 4, containLabel: true },
      tooltip: {
        ...(baseOption(t).tooltip as object),
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: t["border-strong"] } },
        formatter: (params: { dataIndex: number }[]) => {
          const i = params[0]?.dataIndex ?? 0;
          const notes = marks.filter((m) => m.index === i).map((m) => `<div>${escapeHtml(m.text)}</div>`);
          return [
            `<div style="color:${t["text-3"]}">${escapeHtml(labels[i] ?? "")}${partial && i === last ? " (in progress)" : ""}</div>`,
            `<div>${escapeHtml(name)}: <strong>${escapeHtml(show(values[i] ?? Number.NaN))}</strong></div>`,
            previous ? `<div>${escapeHtml(previousName)}: ${escapeHtml(show(previous[i] ?? Number.NaN))}</div>` : "",
            ...notes,
          ].join("");
        },
      },
      xAxis: { ...categoryAxis(t, labels), boundaryGap: false },
      yAxis: valueAxis(t, show),
      series: [
        {
          type: "line",
          name,
          data: values.map((v, i) => (partial && i === last ? null : finite(v))),
          symbol: "circle",
          symbolSize: 8,
          showSymbol: values.length === 1,
          lineStyle: { width: 2, color: t.series },
          itemStyle: { color: t.series, borderColor: t.surface, borderWidth: 2 },
          areaStyle: { color: t.series, opacity: 0.08 },
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            data: [
              ...marks.map((m, i) => ({
                xAxis: m.index,
                lineStyle: { color: t["border-strong"], type: "solid", width: 1 },
                label: { show: true, position: "end", formatter: String(i + 1), color: t["text-2"], fontSize: 11 },
              })),
              ...(thresholds
                ? [
                    { yAxis: thresholds.good, lineStyle: { color: t.positive, type: "dashed", width: 1.5 } },
                    { yAxis: thresholds.poor, lineStyle: { color: t.negative, type: "dashed", width: 1.5 } },
                  ]
                : []),
            ],
          },
        },
        ...(partial
          ? [
              {
                type: "line",
                name,
                data: values.map((v, i) => (i >= last - 1 ? finite(v) : null)),
                symbol: "circle",
                symbolSize: 8,
                showSymbol: false,
                lineStyle: { width: 2, type: "dotted", color: t.series },
                itemStyle: { color: t.series },
              },
            ]
          : []),
        ...(previous
          ? [{ type: "line", name: previousName, data: previous.map(finite), showSymbol: false, lineStyle: { width: 1.5, type: "dashed", color: t.compare }, itemStyle: { color: t.compare } }]
          : []),
      ],
    }),
  };
}

export function columnChart(labels: string[], series: { name: string; values: number[] }[], category = "Period", stacked = false): ChartData {
  return {
    columns: [category, ...series.map((s) => s.name)],
    rows: labels.map((label, i) => [label, ...series.map((s) => s.values[i] ?? 0)]),
    legend: series.length > 1 ? series.map((s, i) => ({ label: s.name, color: `var(--chart-${i + 1})` })) : undefined,
    option: (t) => ({
      ...baseOption(t),
      tooltip: { ...(baseOption(t).tooltip as object), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: t["surface-3"], opacity: 0.5 } } },
      xAxis:
        labels.length <= 8
          ? { ...categoryAxis(t, labels), axisLabel: { color: t["text-3"], fontSize: 11, interval: 0, width: 64, overflow: "break" } }
          : categoryAxis(t, labels),
      yAxis: valueAxis(t, (v) => formatValue(v, "count")),
      series: series.map((s, i) => ({
        type: "bar",
        name: s.name,
        data: s.values,
        stack: stacked ? "all" : undefined,
        barMaxWidth: 24,
        itemStyle: {
          color: series.length > 1 ? t[`chart-${(i + 1) as 1}`] : t.series,
          borderRadius: stacked && i < series.length - 1 ? 0 : [4, 4, 0, 0],
          borderColor: t.surface,
          borderWidth: stacked ? 1 : 0,
        },
      })),
    }),
  };
}

/** Horizontal bars for ranked categories, with the comparison period behind when there is one. */
export function rankChart(category: string, measure: string, rows: { label: string; value: number; previous?: number | null }[], kind: ValueKind = "count"): ChartData {
  const compare = rows.some((r) => r.previous !== undefined && r.previous !== null);
  const reversed = [...rows].reverse();
  return {
    columns: [category, measure, ...(compare ? ["Comparison period"] : [])],
    rows: rows.map((r) => [r.label, r.value, ...(compare ? [r.previous ?? null] : [])]),
    legend: compare
      ? [
          { label: measure, color: rows.some((r) => categoryHue(r.label) !== undefined) ? "var(--text-3)" : "var(--series)" },
          { label: "Comparison period", color: "var(--compare)" },
        ]
      : undefined,
    option: (t) => ({
      ...baseOption(t),
      grid: { left: 4, right: 48, top: 4, bottom: 0, containLabel: true },
      tooltip: { ...(baseOption(t).tooltip as object), trigger: "axis", axisPointer: { type: "none" }, valueFormatter: (v: number) => formatValue(v, kind) },
      xAxis: { ...valueAxis(t), axisLabel: { show: false }, splitLine: { show: false } },
      yAxis: { ...categoryAxis(t, reversed.map((r) => r.label)), axisLine: { show: false }, axisLabel: { color: t["text-2"], fontSize: 11, width: 130, overflow: "truncate" } },
      series: [
        ...(compare
          ? [{ type: "bar", name: "Comparison period", data: reversed.map((r) => r.previous ?? 0), barMaxWidth: 6, itemStyle: { color: t.compare, borderRadius: [0, 3, 3, 0] } }]
          : []),
        {
          type: "bar",
          name: measure,
          data: reversed.map((r) => {
            const hue = categoryHue(r.label);
            return hue === undefined ? r.value : { value: r.value, itemStyle: { color: hue === 0 ? t["text-3"] : t[`chart-${hue}`] } };
          }),
          barMaxWidth: 14,
          itemStyle: { color: t.series, borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: "right", color: t["text-2"], fontSize: 11, formatter: (p: { value: number }) => formatValue(p.value, kind) },
        },
      ],
    }),
  };
}

export const rankRows = (rows: BreakdownRow[] | undefined, limit = 8) =>
  rows?.slice(0, limit).map((r) => ({ label: r.key, value: r.totals.sessions, previous: r.previous?.sessions ?? null }));
