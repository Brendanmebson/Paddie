"use client";

import { BarChart, HeatmapChart, LineChart, SankeyChart, ScatterChart } from "echarts/charts";
import { GridComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import { useEffect, useRef, useState, type RefObject } from "react";

echarts.use([BarChart, HeatmapChart, LineChart, SankeyChart, ScatterChart, GridComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent, VisualMapComponent, CanvasRenderer]);

const TOKENS = [
  "surface", "surface-2", "surface-3", "border", "border-strong", "text", "text-2", "text-3", "accent", "accent-soft",
  "negative", "positive", "warning", "grid", "axis", "compare", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6",
] as const;

export type Tokens = Record<(typeof TOKENS)[number], string> & { font: string; motion: boolean; series: string };

function readTokens(): Omit<Tokens, "series"> {
  const style = getComputedStyle(document.documentElement);
  return {
    ...(Object.fromEntries(TOKENS.map((t) => [t, style.getPropertyValue(`--${t}`).trim()])) as Record<(typeof TOKENS)[number], string>),
    font: getComputedStyle(document.body).fontFamily,
    motion: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}

/** Canvas cannot use CSS variables, so re-read them when the theme or motion preference changes. */
function useTokens() {
  const [tokens, setTokens] = useState<Omit<Tokens, "series"> | null>(null);
  useEffect(() => {
    const update = () => setTokens(readTokens());
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const queries = ["(prefers-color-scheme: dark)", "(prefers-reduced-motion: reduce)"].map((q) => window.matchMedia(q));
    queries.forEach((q) => q.addEventListener("change", update));
    return () => {
      observer.disconnect();
      queries.forEach((q) => q.removeEventListener("change", update));
    };
  }, []);
  return tokens;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function baseOption(t: Tokens): EChartsCoreOption {
  return {
    animation: t.motion,
    animationDuration: 250,
    textStyle: { fontFamily: t.font, color: t["text-3"] },
    grid: { left: 4, right: 12, top: 12, bottom: 4, containLabel: true },
    tooltip: {
      backgroundColor: t.surface,
      borderColor: t.border,
      textStyle: { color: t.text, fontSize: 12, fontFamily: t.font },
      extraCssText: "font-variant-numeric: tabular-nums; box-shadow: 0 8px 24px rgb(0 0 0 / .16); border-radius: 6px;",
      confine: true,
    },
  };
}

export function categoryAxis(t: Tokens, data: string[]) {
  return {
    type: "category" as const,
    data,
    axisLine: { lineStyle: { color: t.axis } },
    axisTick: { show: false },
    axisLabel: { color: t["text-3"], fontSize: 11, hideOverlap: true },
  };
}

export function valueAxis(t: Tokens, formatter?: (v: number) => string) {
  return {
    type: "value" as const,
    splitLine: { lineStyle: { color: t.grid } },
    axisLabel: { color: t["text-3"], fontSize: 11, formatter },
  };
}

export function EChart({
  option,
  height,
  label,
  chartRef,
}: {
  option: (tokens: Tokens) => EChartsCoreOption;
  height: number;
  label: string;
  chartRef?: RefObject<echarts.ECharts | null>;
}) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<echarts.ECharts | null>(null);
  const tokens = useTokens();

  useEffect(() => {
    const chart = echarts.init(element.current!);
    instance.current = chart;
    if (chartRef) chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element.current!);
    return () => {
      observer.disconnect();
      chart.dispose();
      instance.current = null;
    };
  }, [chartRef]);

  useEffect(() => {
    if (!tokens) return;
    // Read from the chart itself, so an enclosing container can set its colour.
    const series = getComputedStyle(element.current!).getPropertyValue("--series").trim();
    instance.current?.setOption(option({ ...tokens, series }), { notMerge: true });
  }, [tokens, option]);

  return <div ref={element} role="img" aria-label={label} style={{ height }} className="w-full" />;
}
