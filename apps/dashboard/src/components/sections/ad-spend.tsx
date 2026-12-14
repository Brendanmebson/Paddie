"use client";

import { Megaphone, Upload } from "lucide-react";
import { useId, useState } from "react";
import { dataSource } from "@/data";
import type { AdPlatform } from "@/data/types";
import { decodeFile, parseAds, type ParsedAds } from "@/lib/ad-csv";
import { formatValue } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { DataTable } from "../data/data-table";
import { Button } from "../ui/button";
import { Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { EmptyState, Panel } from "../ui/panel";

const PLATFORMS: Record<AdPlatform, string> = { google: "Google Ads", meta: "Meta", other: "Other" };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "That did not work.");

export function AdSpendPanel() {
  const { projectId, project, query, key, currency, version, invalidate } = useDashboard();
  const one = projectId !== "all";
  const results = useData(one ? `ads|${key}` : null, () => dataSource.adReport(query), version);
  const [pending, setPending] = useState<ParsedAds | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const fileId = useId();
  const money = (value: number) => formatValue(value, "money", currency);
  const per = (cost: number, count: number) => (count ? cost / count : Number.NaN);

  const choose = async (file: File | undefined) => {
    setPending(null);
    setNote({ text: "" });
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setNote({ text: "That file is over 5 MB. Export a shorter range.", bad: true });
    try {
      setPending(parseAds(decodeFile(await file.arrayBuffer())));
    } catch (error) {
      setNote({ text: messageOf(error), bad: true });
    }
  };
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      setPending(null);
      setNote({ text: done });
      invalidate();
    } catch (error) {
      setNote({ text: messageOf(error), bad: true });
    }
    setBusy(false);
  };

  return (
    <Panel
      id="ads"
      title="Ad spend"
      subtitle={`Uploaded from your ad platforms, in ${project?.currency ?? "the project's currency"}. Campaigns are matched to utm_campaign.`}
    >
      {!one ? (
        <p className="text-sm text-text-3">Choose a project to see its ad spend.</p>
      ) : (
        <>
          <DataTable
            label="Ad spend"
            rows={results}
            rowKey={(r) => `${r.platform}|${r.campaign}`}
            sortBy={2}
            empty={
              <EmptyState icon={Megaphone} title="No ad spend in this range">
                Upload a campaign report, broken down by day, to see what each visit and conversion cost.
              </EmptyState>
            }
            columns={[
              { header: "Campaign", value: (r) => r.campaign },
              { header: "Platform", value: (r) => PLATFORMS[r.platform] },
              { header: "Spend", numeric: true, value: (r) => r.spend, cell: (r) => money(r.spend) },
              { header: "Ad clicks", numeric: true, value: (r) => r.clicks },
              { header: "Sessions", numeric: true, value: (r) => r.sessions },
              { header: "Cost per session", numeric: true, value: (r) => per(r.spend, r.sessions), cell: (r) => money(per(r.spend, r.sessions)) },
              { header: "Converted", numeric: true, value: (r) => r.converted },
              { header: "Cost per conversion", numeric: true, value: (r) => per(r.spend, r.converted), cell: (r) => money(per(r.spend, r.converted)) },
            ]}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm">
            <label htmlFor={fileId} className="text-text-2">CSV from Google Ads or Meta</label>
            <input
              id={fileId}
              type="file"
              accept=".csv,.tsv,.txt"
              className="max-w-full text-sm"
              onChange={(e) => {
                void choose(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {pending && (
              <>
                <span>
                  {pending.rows.length} lines, {money(pending.rows.reduce((sum, r) => sum + r.spend, 0))} in all
                </span>
                <Select aria-label="Platform" value={pending.platform} onChange={(e) => setPending({ ...pending, platform: e.target.value as AdPlatform })}>
                  {Object.entries(PLATFORMS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => void run(() => dataSource.importAdSpend(projectId, pending.rows.map((r) => ({ ...r, platform: pending.platform }))), "Imported.")}
                >
                  <Icon icon={Upload} />
                  Import
                </Button>
              </>
            )}
            {note.text && <span role={note.bad ? "alert" : "status"} className={note.bad ? "text-negative" : "text-positive"}>{note.text}</span>}
            {Boolean(results?.length) && (
              <Button variant="danger" size="sm" className="ml-auto" disabled={busy} onClick={() => confirm("Delete all uploaded ad spend for this project?") && void run(() => dataSource.clearAdSpend(projectId), "Deleted.")}>
                Delete uploaded spend
              </Button>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
