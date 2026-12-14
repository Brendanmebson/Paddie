"use client";

import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { DimensionId } from "@/data/types";
import { useDashboard } from "@/lib/state";
import { LIVE } from "@/lib/supabase/env";
import { ChartPanel } from "../data/chart-panel";
import { MetricStrip, metricFrom } from "../data/metric-strip";
import { Segmented } from "../ui/field";
import { Panel } from "../ui/panel";
import { AdSpendPanel } from "./ad-spend";
import { rankChart, rankRows } from "./charts";
import { BreakdownTable, useQueryData } from "./shared";

function useBreakdown(dimension: DimensionId) {
  const { query, compare } = useDashboard();
  return useQueryData(`breakdown-${dimension}`, () => dataSource.breakdown(query, dimension, compare));
}

export function Traffic() {
  const { query, compare, update } = useDashboard();
  const [campaignBy, setCampaignBy] = useState<"campaign" | "source" | "medium" | "term" | "content">("campaign");
  const [geo, setGeo] = useState<"country" | "region" | "city">("country");

  const summary = useQueryData("summary", () => dataSource.summary(query, compare === "off" ? "previous" : compare));
  const channels = useBreakdown("channel");
  const referrers = useBreakdown("referrer");
  const searches = useBreakdown("search");
  const campaigns = useBreakdown(campaignBy);
  const landing = useBreakdown("entry");
  const places = useBreakdown(geo);

  const channelChart = useMemo(() => channels && rankChart("Channel", "Sessions", rankRows(channels)!), [channels]);
  const geoChart = useMemo(() => places && rankChart(geo, "Sessions", rankRows(places)!), [places, geo]);
  const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  return (
    <>
      <MetricStrip metrics={summary && (["sessions", "users", "bounceRate", "pagesPerSession"] as const).map((id) => metricFrom(id, summary))} />
      <section id="channels" aria-label="Sources and channels" className="grid gap-4 xl:grid-cols-[2fr_3fr]">
        <ChartPanel title="Sessions by channel" data={channelChart} height={260} />
        <Panel title="Sources and channels">
          <BreakdownTable label="Channels" heading="Channel" rows={channels} onSelect={(channel) => update({ filters: { ...query.filters, channel } })} />
        </Panel>
      </section>
      <section id="referrers" aria-label="Referrers and search" className={LIVE ? "grid gap-4" : "grid gap-4 xl:grid-cols-2"}>
        <Panel title="Referrers">
          <BreakdownTable compact label="Referrers" heading="Referrer" rows={referrers} />
        </Panel>
        {!LIVE && (
          <Panel title="Search queries" subtitle="Only searches the referring platform passes on">
            <BreakdownTable compact label="Search queries" heading="Query" rows={searches} />
          </Panel>
        )}
      </section>
      <Panel
        id="campaigns"
        title="Campaigns"
        subtitle="Sessions with UTM parameters"
        actions={
          <Segmented
            label="Group campaigns by"
            value={campaignBy}
            onChange={setCampaignBy}
            options={(["campaign", "source", "medium", "term", "content"] as const).map((v) => ({ value: v, label: title(v) }))}
          />
        }
      >
        <BreakdownTable key={campaignBy} label="Campaigns" heading={title(campaignBy)} rows={campaigns} />
      </Panel>
      {LIVE && <AdSpendPanel />}
      <Panel id="landing" title="Landing pages" subtitle="The first page of each session">
        <BreakdownTable label="Landing pages" heading="Entry page" rows={landing} />
      </Panel>
      <section id="geography" aria-label="Geography" className="grid gap-4 xl:grid-cols-[2fr_3fr]">
        <ChartPanel title={`Sessions by ${geo}`} data={geoChart} height={260} />
        <Panel
          title="Geography"
          actions={
            LIVE ? undefined : <Segmented label="Geography level" value={geo} onChange={setGeo} options={(["country", "region", "city"] as const).map((v) => ({ value: v, label: title(v) }))} />
          }
        >
          <BreakdownTable key={geo} label="Geography" heading={title(geo)} rows={places} />
        </Panel>
      </section>
    </>
  );
}
