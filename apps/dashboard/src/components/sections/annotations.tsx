"use client";

import { Flag, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Annotation } from "@/data/types";
import { formatDate, parseDayKey, todayKey } from "@/lib/dates";
import { useDashboard } from "@/lib/state";
import { newId, useCollection } from "@/lib/use-collection";
import { DataTable } from "../data/data-table";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { Badge, EmptyState, Panel } from "../ui/panel";

export function Annotations() {
  const { projectId, timezone, projects } = useDashboard();
  const annotations = useCollection("annotations");
  const today = todayKey(timezone);
  const [draft, setDraft] = useState({ date: today, text: "", tag: "deploy" as Annotation["tag"] });
  const [tried, setTried] = useState(false);

  return (
    <>
      {projectId !== "all" && (
        <Panel title="New annotation" subtitle="Appears as a vertical line on daily charts">
          <form
            noValidate
            className="grid items-start gap-3 sm:grid-cols-[10rem_10rem_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              setTried(true);
              if (!draft.text.trim() || !draft.date) return;
              void annotations.save({ id: newId("note"), projectId, date: draft.date, text: draft.text.trim(), tag: draft.tag });
              setDraft({ ...draft, text: "" });
              setTried(false);
            }}
          >
            <Field label="Date">{(p) => <Input {...p} type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />}</Field>
            <Field label="Kind">
              {(p) => (
                <Select {...p} value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value as Annotation["tag"] })}>
                  <option value="deploy">Deploy</option>
                  <option value="campaign">Campaign</option>
                  <option value="incident">Incident</option>
                </Select>
              )}
            </Field>
            <Field label="Note" error={tried && !draft.text.trim() ? "Describe what happened." : undefined}>
              {(p) => <Input {...p} maxLength={120} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />}
            </Field>
            <Button type="submit" variant="primary" className="sm:mt-5">Add annotation</Button>
          </form>
        </Panel>
      )}
      <Panel title="Timeline">
        <DataTable
          label="Annotations"
          rows={annotations.items && [...annotations.items].sort((a, b) => b.date.localeCompare(a.date))}
          rowKey={(r) => r.id}
          empty={
            <EmptyState icon={Flag} title="No annotations">
              Mark a deploy, campaign or incident to explain changes on your charts.
            </EmptyState>
          }
          columns={[
            { header: "Date", value: (r) => r.date, cell: (r) => <span className="num whitespace-nowrap">{formatDate(parseDayKey(r.date, timezone) ?? 0, timezone)}</span> },
            { header: "Kind", value: (r) => r.tag, cell: (r) => <Badge tone={r.tag === "incident" ? "negative" : r.tag === "campaign" ? "accent" : "neutral"}>{r.tag}</Badge>, facet: true },
            { header: "Note", value: (r) => r.text },
            ...(projectId === "all" ? [{ header: "Project", value: (r: Annotation) => projects?.find((p) => p.id === r.projectId)?.name ?? r.projectId }] : []),
            {
              header: "Delete",
              numeric: true,
              actions: true,
              value: () => "",
              cell: (r) => (
                <Button variant="ghost" size="icon" className="size-6" aria-label={`Delete annotation ${r.text}`} onClick={() => void annotations.remove(r.id)}>
                  <Icon icon={Trash2} />
                </Button>
              ),
            },
          ]}
        />
      </Panel>
    </>
  );
}
