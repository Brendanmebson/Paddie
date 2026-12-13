"use client";

import { CalendarDays, Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import { dayKey, PRESET_LABELS, todayKey, type RangePreset } from "@/lib/dates";
import { useDashboard } from "@/lib/state";
import { Button } from "../ui/button";
import { Field, Input, Segmented, Switch } from "../ui/field";
import { Icon } from "../ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/overlay";

const PRESETS: RangePreset[] = ["today", "yesterday", "7d", "30d", "90d", "12m"];

export function DateRangePicker() {
  const { preset, custom, query, timezone, compare, update } = useDashboard();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from: "", to: "" });
  const [error, setError] = useState("");
  const today = todayKey(timezone);

  return (
    <div className="flex items-center gap-3">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setError("");
            setDraft({ from: custom.from || dayKey(query.from, timezone), to: custom.to || dayKey(query.to - 1, timezone) });
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="color" aria-label={`Date range: ${PRESET_LABELS[preset]}`}>
            <Icon icon={CalendarDays} />
            <span className="hidden sm:inline">{preset === "custom" ? `${custom.from} to ${custom.to}` : PRESET_LABELS[preset]}</span>
            <Icon icon={ChevronDown} className="hidden text-text-3 sm:block" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-2">
          <ul>
            {PRESETS.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  aria-pressed={p === preset}
                  onClick={() => {
                    update({ range: p });
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-sm hover:bg-surface-3 aria-pressed:font-semibold"
                >
                  {PRESET_LABELS[p]}
                  {p === preset && <Icon icon={Check} className="text-accent" />}
                </button>
              </li>
            ))}
          </ul>
          <form
            className="mt-2 border-t border-border pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.from || !draft.to || draft.from > draft.to) return setError("Choose a start date on or before the end date.");
              if (draft.from > today) return setError("The start date is in the future.");
              update({ range: "custom", from: draft.from, to: draft.to });
              setOpen(false);
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <Field label="From">{(p) => <Input {...p} type="date" max={today} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />}</Field>
              <Field label="To">{(p) => <Input {...p} type="date" max={today} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />}</Field>
            </div>
            {error && (
              <p role="alert" className="mt-1 text-xs text-negative">
                {error}
              </p>
            )}
            <Button type="submit" size="sm" className="mt-2 w-full">
              Apply custom range
            </Button>
          </form>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border px-1 pt-2">
            <span className="text-xs text-text-3">Compare with</span>
            <Segmented
              label="Compare with"
              value={compare}
              onChange={(value) => update({ compare: value })}
              options={[
                { value: "off", label: "Off" },
                { value: "previous", label: "Previous" },
                { value: "year", label: "Last year" },
              ]}
            />
          </div>
        </PopoverContent>
      </Popover>
      <span className="hidden md:inline-flex">
        <Switch label="Compare" checked={compare !== "off"} onChange={(on) => update({ compare: on ? "previous" : "off" })} />
      </span>
    </div>
  );
}
