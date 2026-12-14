"use client";

import { Bell, Trash2 } from "lucide-react";
import { useState } from "react";
import { dataSource } from "@/data";
import type { Alert, AlertMetric } from "@/data/types";
import { formatDate } from "@/lib/dates";
import { LIVE } from "@/lib/supabase/env";
import { alertLabel, EVENT_ALERTS, formatValue, isEventMetric, METRIC_IDS, METRICS } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useRecentAlerts } from "@/lib/use-alerts";
import { newId, useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { DataTable } from "../data/data-table";
import { isEmail, isWebhook } from "./schedule";
import { Button } from "../ui/button";
import { Field, Input, Select, Switch } from "../ui/field";
import { Icon } from "../ui/icon";
import { Badge, EmptyState, Panel } from "../ui/panel";

export function Alerts() {
  const { projectId, currency, projects, timezone, version } = useDashboard();
  const deliveries = useData(LIVE && projectId ? `deliveries|${projectId}` : null, () => dataSource.deliveries(projectId), version);
  const alerts = useCollection("alerts");
  const triggered = useRecentAlerts();
  const [draft, setDraft] = useState({ metric: "sessions" as AlertMetric, comparator: "below" as Alert["comparator"], threshold: "", period: "day" as NonNullable<Alert["period"]>, channel: "email" as Alert["channel"], target: "" });
  const [error, setError] = useState<{ threshold?: string; target?: string }>({});
  // Deploys and outages are reported as they happen, so there is nothing to compare or add up.
  const event = isEventMetric(draft.metric);
  const percent = !isEventMetric(draft.metric) && METRICS[draft.metric].kind === "percent";
  const condition = ({ metric, comparator, threshold, period }: Alert) =>
    isEventMetric(metric)
      ? alertLabel(metric)
      : `${METRICS[metric].label} ${comparator} ${formatValue(threshold, METRICS[metric].kind, currency)}, over ${period === "hour" ? "an hour" : "24 hours"}`;

  return (
    <>
      <Panel title={LIVE ? "Recently triggered" : "Triggered yesterday"}>
        {triggered?.length ? (
          <ul className="divide-y divide-border">
            {triggered.map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-2">
                <Icon icon={Bell} className="text-warning" />
                {a.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-3">{projectId === "all" ? "Choose a project to check its rules." : "No rule was triggered."}</p>
        )}
      </Panel>
      <Panel title="Alert rules" subtitle={LIVE ? "Checked every minute. An alert fires when its condition starts to hold, at most once per window." : "The demo checks rules against each full day and sends nothing."}>
        <DataTable
          label="Alert rules"
          searchable={false}
          rows={alerts.items}
          rowKey={(r) => r.id}
          empty={
            <EmptyState icon={Bell} title="No alert rules">
              Add a rule below to be told when a figure crosses a threshold.
            </EmptyState>
          }
          columns={[
            { header: "Condition", value: condition },
            ...(projectId === "all" ? [{ header: "Project", value: (r: Alert) => projects?.find((p) => p.id === r.projectId)?.name ?? r.projectId }] : []),
            { header: "Delivery", value: (r) => r.channel, cell: (r) => <Badge>{r.channel}</Badge> },
            { header: "Target", value: (r) => r.target },
            { header: "Enabled", value: (r) => (r.enabled ? "On" : "Off"), cell: (r) => <Switch label={r.enabled ? "On" : "Off"} checked={r.enabled} onChange={(enabled) => void alerts.save({ ...r, enabled })} /> },
            {
              header: "Delete",
              numeric: true,
              actions: true,
              value: () => "",
              cell: (r) => (
                <Button variant="ghost" size="icon" className="size-6" aria-label={`Delete alert on ${alertLabel(r.metric)}`} onClick={() => void alerts.remove(r.id)}>
                  <Icon icon={Trash2} />
                </Button>
              ),
            },
          ]}
        />
      </Panel>
      {LIVE && (
        <Panel title="Deliveries" subtitle="Alerts and scheduled reports that were due">
          <DataTable
            label="Deliveries"
            searchable={false}
            pageSize={8}
            rows={deliveries}
            rowKey={(d) => d.id}
            empty={
              <EmptyState icon={Bell} title="Nothing sent yet">
                What is sent, and anything that could not be, shows here.
              </EmptyState>
            }
            columns={[
              { header: "Due", value: (d) => d.at, cell: (d) => formatDate(d.at, timezone) },
              {
                header: "What",
                value: (d) => {
                  if (d.kind === "report") return `Report: ${d.payload.report}`;
                  if (d.kind === "deploy") return "Alert: Failed deploy";
                  if (d.kind === "uptime") return `Alert: Site ${d.payload.state === "down" ? "down" : "recovered"}`;
                  return `Alert: ${METRICS[d.payload.metric!].label}`;
                },
              },
              { header: "Delivery", value: (d) => d.channel, cell: (d) => <Badge>{d.channel}</Badge> },
              { header: "Status", value: (d) => (d.sent ? "Sent" : (d.error ?? "Waiting")) },
            ]}
          />
        </Panel>
      )}
      {projectId !== "all" && (
        <Panel title="New alert">
          <form
            noValidate
            className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(6,1fr)_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              const next: typeof error = {};
              const threshold = Number(draft.threshold);
              if (!event && (draft.threshold === "" || !Number.isFinite(threshold) || threshold < 0)) next.threshold = "Enter a number of 0 or more.";
              if (draft.channel === "email" ? !isEmail(draft.target) : !isWebhook(draft.target)) next.target = draft.channel === "email" ? "Enter an email address." : "Enter an https URL.";
              setError(next);
              if (Object.keys(next).length) return;
              const rule = event
                ? { comparator: "above" as const, threshold: 0, period: "day" as const }
                : { comparator: draft.comparator, threshold: percent ? threshold / 100 : threshold, period: draft.period };
              void alerts.save({ id: newId(), projectId, metric: draft.metric, ...rule, channel: draft.channel, target: draft.target, enabled: true });
              setDraft({ ...draft, threshold: "", target: "" });
            }}
          >
            <Field label="Metric">
              {(p) => (
                <Select {...p} value={draft.metric} onChange={(e) => setDraft({ ...draft, metric: e.target.value as AlertMetric })}>
                  {METRIC_IDS.map((m) => (
                    <option key={m} value={m}>{METRICS[m].label}</option>
                  ))}
                  {LIVE && Object.entries(EVENT_ALERTS).map(([m, label]) => <option key={m} value={m}>{label}</option>)}
                </Select>
              )}
            </Field>
            {!event && (
              <>
                <Field label="When it is">
                  {(p) => (
                    <Select {...p} value={draft.comparator} onChange={(e) => setDraft({ ...draft, comparator: e.target.value as Alert["comparator"] })}>
                      <option value="below">Below</option>
                      <option value="above">Above</option>
                    </Select>
                  )}
                </Field>
                <Field label={percent ? "Threshold (%)" : "Threshold"} error={error.threshold}>
                  {(p) => <Input {...p} type="number" min={0} value={draft.threshold} onChange={(e) => setDraft({ ...draft, threshold: e.target.value })} />}
                </Field>
                <Field label="Over the last">
                  {(p) => (
                    <Select {...p} value={draft.period} onChange={(e) => setDraft({ ...draft, period: e.target.value as "hour" | "day" })}>
                      <option value="day">24 hours</option>
                      <option value="hour">Hour</option>
                    </Select>
                  )}
                </Field>
              </>
            )}
            <Field label="Deliver by">
              {(p) => (
                <Select {...p} value={draft.channel} onChange={(e) => setDraft({ ...draft, channel: e.target.value as Alert["channel"] })}>
                  <option value="email">Email</option>
                  <option value="webhook">Webhook</option>
                </Select>
              )}
            </Field>
            <Field label={draft.channel === "email" ? "Email address" : "Webhook URL"} error={error.target}>
              {(p) => <Input {...p} value={draft.target} onChange={(e) => setDraft({ ...draft, target: e.target.value })} />}
            </Field>
            <Button type="submit" variant="primary" className="self-end xl:mt-5 xl:self-start">Add alert</Button>
          </form>
        </Panel>
      )}
    </>
  );
}
