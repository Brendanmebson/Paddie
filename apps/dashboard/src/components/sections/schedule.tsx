"use client";

import { useState } from "react";
import type { SavedReport, Schedule } from "@/data/types";
import { isValidOrigin } from "@/lib/validate";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Modal } from "../ui/overlay";

const EVERY = { day: "Daily", week: "Mondays", month: "Monthly on the 1st" };

export const scheduleText = (schedule: Schedule | undefined) =>
  schedule ? `${EVERY[schedule.every]} at ${String(schedule.hour).padStart(2, "0")}:00, by ${schedule.channel}` : "Not scheduled";

export const isEmail = (value: string) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value);

export function isWebhook(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && isValidOrigin(url.origin);
  } catch {
    return false;
  }
}

export function ScheduleDialog({
  report,
  onClose,
  onSave,
}: {
  report: SavedReport;
  onClose: () => void;
  onSave: (schedule: Schedule | undefined) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Schedule>(report.schedule ?? { every: "week", hour: 8, channel: "email", target: "" });
  const [error, setError] = useState("");

  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={`Schedule ${report.name}`} description="Sent in the project's time zone: the day, week or month before.">
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const target = draft.target.trim();
          if (draft.channel === "email" ? !isEmail(target) : !isWebhook(target)) {
            return setError(draft.channel === "email" ? "Enter an email address." : "Enter an https URL.");
          }
          void onSave({ ...draft, target });
        }}
      >
        <Field label="How often">
          {(p) => (
            <Select {...p} value={draft.every} onChange={(e) => setDraft({ ...draft, every: e.target.value as Schedule["every"] })}>
              {Object.entries(EVERY).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="At">
          {(p) => (
            <Select {...p} value={draft.hour} onChange={(e) => setDraft({ ...draft, hour: Number(e.target.value) })}>
              {Array.from({ length: 24 }, (_, hour) => (
                <option key={hour} value={hour}>{`${String(hour).padStart(2, "0")}:00`}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Deliver by">
          {(p) => (
            <Select {...p} value={draft.channel} onChange={(e) => setDraft({ ...draft, channel: e.target.value as Schedule["channel"] })}>
              <option value="email">Email</option>
              <option value="webhook">Webhook</option>
            </Select>
          )}
        </Field>
        <Field label={draft.channel === "email" ? "Email address" : "Webhook URL"} error={error || undefined}>
          {(p) => <Input {...p} value={draft.target} onChange={(e) => setDraft({ ...draft, target: e.target.value })} />}
        </Field>
        <div className="flex justify-end gap-2">
          {report.schedule && (
            <Button type="button" variant="ghost" onClick={() => void onSave(undefined)}>
              Stop sending
            </Button>
          )}
          <Button type="submit" variant="primary">Save schedule</Button>
        </div>
      </form>
    </Modal>
  );
}
