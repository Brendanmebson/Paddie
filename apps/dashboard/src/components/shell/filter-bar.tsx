"use client";

import { Bookmark, Columns2, ListFilter, Trash2, X } from "lucide-react";
import { useState } from "react";
import { dataSource } from "@/data";
import type { Filters, Segment } from "@/data/types";
import { change, formatValue, METRICS, type ValueKind } from "@/lib/format";
import { FILTER_KEYS, useDashboard } from "@/lib/state";
import { LIVE } from "@/lib/supabase/env";
import { newId, useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { Delta } from "../data/num";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal, Popover, PopoverContent, PopoverTrigger, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../ui/overlay";
import { Skeleton } from "../ui/panel";

const LABELS: Record<keyof Filters, string> = {
  country: "Country",
  device: "Device",
  browser: "Browser",
  channel: "Source channel",
  campaign: "Campaign",
  path: "Page path",
  event: "Event",
  plan: "Event property: plan",
};

export function FilterBar() {
  const { query, key, version, update, projectId } = useDashboard();
  const [open, setOpen] = useState(false);
  const [dimension, setDimension] = useState<keyof Filters>("country");
  const [naming, setNaming] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const options = useData(open ? `options|${key}` : null, () => dataSource.filterOptions(query), version);
  const segments = useCollection("segments");
  const active = FILTER_KEYS.filter((k) => query.filters[k]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="color" size="sm" className="px-3">
            <Icon icon={ListFilter} />
            Filter
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-64 flex-col gap-2 p-3">
          <Field label="Dimension">
            {(p) => (
              <Select {...p} value={dimension} onChange={(e) => setDimension(e.target.value as keyof Filters)}>
                {FILTER_KEYS.filter((k) => !LIVE || (k !== "event" && k !== "plan")).map((k) => (
                  <option key={k} value={k}>
                    {LABELS[k]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Is">
            {(p) => (
              <Select
                {...p}
                value=""
                onChange={(e) => {
                  update({ filters: { ...query.filters, [dimension]: e.target.value } });
                  setOpen(false);
                }}
              >
                <option value="" disabled>
                  {!options ? "Loading values" : options[dimension].length ? "Choose a value" : "No values in this range"}
                </option>
                {options?.[dimension].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            )}
          </Field>
        </PopoverContent>
      </Popover>

      {active.map((k) => (
        <span key={k} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface pl-2 text-xs">
          <span className="text-text-3">{LABELS[k]}</span>
          <span className="font-medium">{query.filters[k]}</span>
          <Button variant="ghost" size="icon" className="size-6" aria-label={`Remove ${LABELS[k]} filter`} onClick={() => update({ filters: { ...query.filters, [k]: undefined } })}>
            <Icon icon={X} />
          </Button>
        </span>
      ))}
      {active.length > 0 && (
        <Button variant="ghost" size="sm" onClick={() => update({ filters: {} })}>
          Clear
        </Button>
      )}

      {/* Saved segments arrive in Phase 4. */}
      {!LIVE && <div className="ml-auto flex items-center gap-1">
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <Icon icon={Bookmark} />
              Segments
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>Apply a segment</MenuLabel>
            {segments.items?.map((s) => (
              <MenuItem key={s.id} onSelect={() => update({ filters: s.filters })}>
                {s.name}
              </MenuItem>
            ))}
            {segments.items?.length === 0 && <p className="px-2 py-1 text-sm text-text-3">No saved segments.</p>}
            <MenuSeparator />
            <MenuItem disabled={!active.length || projectId === "all"} className="data-[disabled]:opacity-50" onSelect={() => setNaming("")}>
              <Icon icon={Bookmark} />
              Save current filters
            </MenuItem>
            {segments.items?.map((s) => (
              <MenuItem key={`rm-${s.id}`} onSelect={() => void segments.remove(s.id)}>
                <Icon icon={Trash2} />
                Delete {s.name}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
        <Button variant="ghost" size="sm" onClick={() => setComparing(true)}>
          <Icon icon={Columns2} />
          Compare segments
        </Button>
      </div>}

      <Modal open={naming !== null} onOpenChange={(o) => !o && setNaming(null)} title="Save segment">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!naming?.trim()) return;
            void segments.save({ id: newId("segment"), projectId, name: naming.trim(), filters: query.filters });
            setNaming(null);
          }}
        >
          <Field label="Segment name" className="flex-1">
            {(p) => <Input {...p} value={naming ?? ""} onChange={(e) => setNaming(e.target.value)} />}
          </Field>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </form>
      </Modal>
      <Modal open={comparing} onOpenChange={setComparing} title="Compare segments" description="Both use the selected date range.">
        {comparing && <SegmentComparison segments={segments.items ?? []} />}
      </Modal>
    </div>
  );
}

function SegmentComparison({ segments }: { segments: Segment[] }) {
  const { query, key, version, currency } = useDashboard();
  const [chosen, setChosen] = useState<[string, string]>([segments[0]?.id ?? "", segments[1]?.id ?? ""]);
  const [a, b] = chosen.map((id) => segments.find((s) => s.id === id));
  const load = (segment: Segment | undefined) => dataSource.summary({ ...query, filters: segment?.filters ?? {} }, "off").then((s) => s.totals);
  const left = useData(`segment|${key}|${a?.id}`, () => load(a), version);
  const right = useData(`segment|${key}|${b?.id}`, () => load(b), version);
  const rows = ["users", "sessions", "pageviews", "bounceRate", "avgDuration", "conversionRate"] as const;
  const show = (v: number, kind: ValueKind) => formatValue(v, kind, currency);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        {chosen.map((id, i) => (
          <Field key={i} label={i ? "Segment B" : "Segment A"}>
            {(p) => (
              <Select {...p} value={id} onChange={(e) => setChosen(i ? [chosen[0], e.target.value] : [e.target.value, chosen[1]])}>
                <option value="">All sessions</option>
                {segments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ))}
      </div>
      {!left || !right ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-text-3">
              <th scope="col" className="py-1 text-left font-medium">Metric</th>
              <th scope="col" className="py-1 text-right font-medium">{a?.name ?? "All sessions"}</th>
              <th scope="col" className="py-1 text-right font-medium">{b?.name ?? "All sessions"}</th>
              <th scope="col" className="py-1 text-right font-medium">B vs A</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((id) => (
              <tr key={id} className="border-b border-border last:border-0">
                <th scope="row" className="py-1.5 text-left font-normal text-text-2">{METRICS[id].label}</th>
                <td className="py-1.5 text-right">{show(left[id], METRICS[id].kind)}</td>
                <td className="py-1.5 text-right">{show(right[id], METRICS[id].kind)}</td>
                <td className="py-1.5 text-right">
                  <Delta ratio={change(right[id], left[id])} higherIsBetter={METRICS[id].higherIsBetter} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
