"use client";

import { Plus, Target, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { dataSource } from "@/data";
import type { Funnel, Goal } from "@/data/types";
import { change, formatPercent } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { newId, useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { ChartPanel } from "../data/chart-panel";
import { DataTable } from "../data/data-table";
import { Delta, Num } from "../data/num";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";
import { EmptyState, Panel, Skeleton } from "../ui/panel";
import { rankChart, trendChart } from "./charts";
import { useQueryData } from "./shared";

export function Conversions() {
  const { query, compare, timezone, projectId, version, key, currency } = useDashboard();
  const combined = projectId === "all";
  const goals = useCollection("goals");
  const funnels = useCollection("funnels");
  const results = useQueryData("goals", () => dataSource.goals(query, compare === "off" ? "previous" : compare));
  const forms = useQueryData("forms", () => dataSource.forms(query));
  const [goalId, setGoalId] = useState("");
  const [funnelId, setFunnelId] = useState("");
  const [adding, setAdding] = useState<"goal" | "funnel" | null>(null);

  const selected = results?.results.find((r) => r.goal.id === goalId) ?? results?.results[0];
  const funnel = funnels.items?.find((f) => f.id === funnelId) ?? funnels.items?.[0];
  const counts = useData(funnel ? `funnel|${key}|${funnel.id}` : null, () => dataSource.funnel({ ...query, projectId: funnel!.projectId }, funnel!.steps), version);

  const goalChart = useMemo(
    () => results && selected && trendChart({ starts: results.starts, granularity: results.granularity, timezone, name: selected.goal.name, values: selected.series }),
    [results, selected, timezone],
  );
  const funnelRows = funnel && counts?.map((count, i) => ({
    step: `${i + 1}. ${funnel.steps[i]?.name}`,
    count,
    ofStart: counts[0] ? count / counts[0] : 0,
    dropped: i ? (counts[i - 1] as number) - count : 0,
    dropRate: i && counts[i - 1] ? 1 - count / (counts[i - 1] as number) : 0,
  }));
  const funnelChart = useMemo(
    () => funnel && counts && rankChart("Step", "Sessions", counts.map((value, i) => ({ label: `${i + 1}. ${funnel.steps[i]?.name}`, value }))),
    [funnel, counts],
  );

  return (
    <>
      <section id="goals" aria-label="Goals" className="flex flex-col gap-4">
        <Panel
          title="Goals"
          subtitle="A conversion is a session that completes the goal"
          actions={
            !combined && (
              <Button size="sm" onClick={() => setAdding("goal")}>
                <Icon icon={Plus} />
                New goal
              </Button>
            )
          }
        >
          <DataTable
            label="Goals"
            searchable={false}
            rows={results?.results}
            rowKey={(r) => r.goal.id}
            onSelect={(r) => setGoalId(r.goal.id)}
            empty={
              <EmptyState icon={Target} title="No goals yet">
                Create a goal for a page path or an event name, for example the path /thank-you or the event signup.
              </EmptyState>
            }
            columns={[
              { header: "Goal", value: (r) => r.goal.name },
              { header: "Matches", value: (r) => `${r.goal.kind === "url" ? "Path" : "Event"} ${r.goal.match}` },
              { header: "Conversions", numeric: true, value: (r) => r.conversions, cell: (r) => <Num value={r.conversions} /> },
              { header: "Rate", numeric: true, value: (r) => r.rate, cell: (r) => <Num value={r.rate} kind="percent" /> },
              { header: "Change", numeric: true, value: (r) => change(r.rate, r.previousRate) ?? Number.NaN, cell: (r) => <Delta ratio={change(r.rate, r.previousRate)} /> },
              { header: "Value", numeric: true, value: (r) => (combined ? Number.NaN : r.value), cell: (r) => (combined || !r.value ? "-" : <Num value={r.value} kind="money" currency={currency} />) },
              {
                header: "Delete",
                numeric: true,
                actions: true,
                value: () => "",
                cell: (r) => (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={`Delete goal ${r.goal.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void goals.remove(r.goal.id);
                    }}
                  >
                    <Icon icon={Trash2} />
                  </Button>
                ),
              },
            ]}
          />
        </Panel>
        {selected && <ChartPanel title={`Conversions: ${selected.goal.name}`} data={goalChart} height={220} />}
      </section>

      <section id="funnels" aria-label="Funnels" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Funnel" value={funnel?.id ?? ""} onChange={(e) => setFunnelId(e.target.value)}>
            {funnels.items?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
          {!combined && (
            <Button size="sm" onClick={() => setAdding("funnel")}>
              <Icon icon={Plus} />
              New funnel
            </Button>
          )}
          {funnel && !combined && (
            <Button size="sm" variant="ghost" onClick={() => void funnels.remove(funnel.id)}>
              <Icon icon={Trash2} />
              Delete funnel
            </Button>
          )}
        </div>
        {funnels.items?.length === 0 ? (
          <Panel title="Funnel">
            <EmptyState icon={Target} title="No funnels yet">
              Add the pages and events a visitor passes through, in order, to see where they drop off.
            </EmptyState>
          </Panel>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            <ChartPanel title={funnel?.name ?? "Funnel"} data={funnelChart} height={260} />
            <Panel title="Step drop-off">
              <DataTable
                label="Funnel steps"
                searchable={false}
                pageSize={10}
                rows={funnelRows}
                rowKey={(r) => r.step}
                columns={[
                  { header: "Step", value: (r) => r.step },
                  { header: "Sessions", numeric: true, value: (r) => r.count },
                  { header: "Of first step", numeric: true, value: (r) => r.ofStart, cell: (r) => formatPercent(r.ofStart) },
                  { header: "Dropped", numeric: true, value: (r) => r.dropped },
                  { header: "Drop rate", numeric: true, value: (r) => r.dropRate, cell: (r) => formatPercent(r.dropRate) },
                ]}
              />
            </Panel>
          </div>
        )}
      </section>

      <Panel id="forms" title="Form submissions" subtitle="Field values are never recorded">
        {!forms ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <DataTable
            label="Forms"
            searchable={false}
            rows={forms}
            rowKey={(r) => r.form}
            columns={[
              { header: "Form", value: (r) => r.form },
              { header: "Submitted", numeric: true, value: (r) => r.success + r.failure },
              { header: "Succeeded", numeric: true, value: (r) => r.success },
              { header: "Failed", numeric: true, value: (r) => r.failure },
              { header: "Success rate", numeric: true, value: (r) => r.success / (r.success + r.failure), cell: (r) => formatPercent(r.success / (r.success + r.failure)) },
            ]}
          />
        )}
      </Panel>

      <Modal open={adding === "goal"} onOpenChange={(o) => !o && setAdding(null)} title="New goal">
        <GoalForm
          onSave={(goal) => {
            void goals.save({ ...goal, id: newId("goal"), projectId });
            setAdding(null);
          }}
        />
      </Modal>
      <Modal open={adding === "funnel"} onOpenChange={(o) => !o && setAdding(null)} title="New funnel" description="Two to six steps, in the order visitors take them.">
        <FunnelForm
          onSave={(f) => {
            const id = newId("funnel");
            void funnels.save({ ...f, id, projectId });
            setFunnelId(id);
            setAdding(null);
          }}
        />
      </Modal>
    </>
  );
}

function GoalForm({ onSave }: { onSave: (goal: Pick<Goal, "name" | "kind" | "match" | "value">) => void }) {
  const [draft, setDraft] = useState({ name: "", kind: "url" as Goal["kind"], match: "", value: "0" });
  const [tried, setTried] = useState(false);
  const badMatch = draft.kind === "url" ? !draft.match.startsWith("/") : !draft.match.trim();
  return (
    <form
      noValidate
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (draft.name.trim() && !badMatch && Number(draft.value) >= 0) onSave({ name: draft.name.trim(), kind: draft.kind, match: draft.match.trim(), value: Number(draft.value) });
      }}
    >
      <Field label="Name" error={tried && !draft.name.trim() ? "Enter a name." : undefined}>
        {(p) => <Input {...p} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}
      </Field>
      <Field label="Type">
        {(p) => (
          <Select {...p} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Goal["kind"] })}>
            <option value="url">Page path</option>
            <option value="event">Event name</option>
          </Select>
        )}
      </Field>
      <Field label={draft.kind === "url" ? "Path" : "Event name"} error={tried && badMatch ? (draft.kind === "url" ? "A path starts with /." : "Enter an event name.") : undefined}>
        {(p) => <Input {...p} value={draft.match} onChange={(e) => setDraft({ ...draft, match: e.target.value })} />}
      </Field>
      <Field label="Value per conversion" hint="Optional. Events that send their own value override it.">
        {(p) => <Input {...p} type="number" min={0} value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />}
      </Field>
      <Button type="submit" variant="primary" className="justify-self-end">
        Save goal
      </Button>
    </form>
  );
}

function FunnelForm({ onSave }: { onSave: (funnel: Pick<Funnel, "name" | "steps">) => void }) {
  const [name, setName] = useState("");
  const [steps, setSteps] = useState<{ kind: Goal["kind"]; match: string }[]>([
    { kind: "url", match: "" },
    { kind: "url", match: "" },
  ]);
  const [error, setError] = useState("");
  const set = (i: number, patch: Partial<(typeof steps)[number]>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <form
      noValidate
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Enter a funnel name.");
        if (steps.some((s) => (s.kind === "url" ? !s.match.startsWith("/") : !s.match.trim()))) return setError("Every step needs a path starting with / or an event name.");
        onSave({ name: name.trim(), steps: steps.map((s) => ({ ...s, match: s.match.trim(), name: s.match.trim() })) });
      }}
    >
      <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      {steps.map((step, i) => (
        <fieldset key={i} className="flex items-center gap-2">
          <legend className="sr-only">Step {i + 1}</legend>
          <span className="num w-4 text-text-3">{i + 1}</span>
          <Select aria-label={`Step ${i + 1} type`} value={step.kind} onChange={(e) => set(i, { kind: e.target.value as Goal["kind"] })} className="w-28 shrink-0">
            <option value="url">Path</option>
            <option value="event">Event</option>
          </Select>
          <Input aria-label={`Step ${i + 1} match`} value={step.match} onChange={(e) => set(i, { match: e.target.value })} />
          <Button variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} disabled={steps.length <= 2} onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
            <Icon icon={Trash2} />
          </Button>
        </fieldset>
      ))}
      {error && (
        <p role="alert" className="text-xs text-negative">
          {error}
        </p>
      )}
      <div className="flex justify-between">
        <Button size="sm" disabled={steps.length >= 6} onClick={() => setSteps([...steps, { kind: "url", match: "" }])}>
          <Icon icon={Plus} />
          Add step
        </Button>
        <Button type="submit" variant="primary">
          Save funnel
        </Button>
      </div>
    </form>
  );
}
