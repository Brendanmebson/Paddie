"use client";

import { useMemo } from "react";
import { dataSource } from "@/data";
import type { DimensionId } from "@/data/types";
import { useDashboard } from "@/lib/state";
import { ChartPanel } from "../data/chart-panel";
import { Panel } from "../ui/panel";
import { rankChart, rankRows } from "./charts";
import { BreakdownTable, useQueryData } from "./shared";

function Dimension({ dimension, title }: { dimension: DimensionId; title: string }) {
  const { query, compare } = useDashboard();
  const rows = useQueryData(`breakdown-${dimension}`, () => dataSource.breakdown(query, dimension, compare));
  const chart = useMemo(() => rows && rankChart(title, "Sessions", rankRows(rows, 6)!), [rows, title]);
  return (
    <div className="grid gap-4 xl:grid-cols-[2fr_3fr]">
      <ChartPanel title={`Sessions by ${title.toLowerCase()}`} data={chart} height={240} />
      <Panel title={title}>
        <BreakdownTable label={title} heading={title} rows={rows} pageSize={7} />
      </Panel>
    </div>
  );
}

export function Technology() {
  return (
    <>
      <section id="devices" aria-label="Devices">
        <Dimension dimension="device" title="Device" />
      </section>
      <section id="browsers" aria-label="Browsers and systems" className="flex flex-col gap-4">
        <Dimension dimension="browser" title="Browser" />
        <Dimension dimension="os" title="Operating system" />
      </section>
      <section id="screens" aria-label="Screens and language" className="flex flex-col gap-4">
        <Dimension dimension="screen" title="Screen size" />
        <Dimension dimension="language" title="Language" />
      </section>
    </>
  );
}
