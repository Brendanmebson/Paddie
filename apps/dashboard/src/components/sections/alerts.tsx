"use client";

import { Bell, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Alert, MetricId } from "@/data/types";
import { formatValue, METRIC_IDS, METRICS } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { useRecentAlerts } from "@/lib/use-alerts";
import { newId, useCollection } from "@/lib/use-collection";
import { isValidOrigin } from "@/lib/validate";
import { DataTable } from "../data/data-table";
import { Button } from "../ui/button";
import { Field, Input, Select, Switch } from "../ui/field";
import { Icon } from "../ui/icon";
import { Badge, EmptyState, Panel } from "../ui/panel";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isWebhook(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && isValidOrigin(url.origin);
  } catch {
    return false;
  }
}

export function Alerts() {
  const { projectId, currency, projects } = useDashboard();
  const alerts = useCollection("alerts");
  const triggered = useRecentAlerts();
  const [draft, setDraft] = useState({ metric: "sessions" as MetricId, comparator: "below" as Alert["comparator"], threshold: "", channel: "email" as Alert["channel"], target: "" });
  const [error, setError] = useState<{ threshold?: string; target?: string }>({});
  const percent = METRICS[draft.metric].kind === "percent";
  const shown = (a: Alert) => formatValue(a.threshold, METRICS[a.metric].kind, currency);

  return (
    <>
      <Panel title="Triggered yesterday">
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
      <Panel title="Alert rules" subtitle="Rules are checked against each full day. Email and webhook delivery arrive with the backend.">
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
            { header: "Condition", value: (r) => `${METRICS[r.metric].label} ${r.comparator} ${shown(r)}` },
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
                <Button variant="ghost" size="icon" className="size-6" aria-label={`Delete alert on ${METRICS[r.metric].label}`} onClick={() => void alerts.remove(r.id)}>
                  <Icon icon={Trash2} />
                </Button>
              ),
            },
          ]}
        />
      </Panel>
      {projectId !== "all" && (
        <Panel title="New alert">
          <form
            noValidate
            className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(5,1fr)_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              const next: typeof error = {};
              const threshold = Number(draft.threshold);
              if (draft.threshold === "" || !Number.isFinite(threshold) || threshold < 0) next.threshold = "Enter a number of 0 or more.";
              if (draft.channel === "email" ? !EMAIL.test(draft.target) : !isWebhook(draft.target)) next.target = draft.channel === "email" ? "Enter an email address." : "Enter an https URL.";
              setError(next);
              if (Object.keys(next).length) return;
              void alerts.save({ id: newId("alert"), projectId, metric: draft.metric, comparator: draft.comparator, threshold: percent ? threshold / 100 : threshold, channel: draft.channel, target: draft.target, enabled: true });
              setDraft({ ...draft, threshold: "", target: "" });
            }}
          >
            <Field label="Metric">
              {(p) => (
                <Select {...p} value={draft.metric} onChange={(e) => setDraft({ ...draft, metric: e.target.value as MetricId })}>
                  {METRIC_IDS.map((m) => (
                    <option key={m} value={m}>{METRICS[m].label}</option>
                  ))}
                </Select>
              )}
            </Field>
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
