"use client";

import { CircleCheck, CircleDashed, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { dataSource } from "@/data";
import type { Project } from "@/data/types";
import { LIVE } from "@/lib/supabase/env";
import { useDashboard } from "@/lib/state";
import { validateProject, normalizeDomain, type ProjectErrors, type ProjectForm } from "@/lib/validate";
import { InstallSnippet } from "../data/install-snippet";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";

export const TIMEZONES = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];
export const CURRENCIES = ["USD", "EUR", "GBP", "NGN", "GHS", "KES", "ZAR", "CAD", "INR", "BRL"];

const blank: ProjectForm = { name: "", domain: "", timezone: "UTC", currency: "USD", origins: "" };

export function AddProject() {
  const { invalidate, update, projects } = useDashboard();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<ProjectErrors>({});
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<Project | null>(null);
  const [check, setCheck] = useState<"idle" | "checking" | "received" | "none">("idle");

  const [failure, setFailure] = useState("");
  const watching = useRef(false);

  // Real events take a moment to arrive, so keep looking for a minute.
  const verify = async (id: string) => {
    setCheck("checking");
    watching.current = true;
    for (let attempt = 0; attempt < (LIVE ? 30 : 1) && watching.current; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 2000));
      if ((await dataSource.verifyInstallation(id)).received) {
        invalidate();
        return setCheck("received");
      }
    }
    setCheck("none");
  };

  const set = (key: keyof ProjectForm) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  const close = (next: boolean) => {
    setOpen(next);
    watching.current = false;
    if (next) {
      setForm({ ...blank, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setErrors({});
      setCreated(null);
      setCheck("idle");
      setFailure("");
    } else if (created) update({ project: created.id });
  };

  const submit = async () => {
    const result = validateProject(form, projects?.map((p) => p.domain) ?? []);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    setFailure("");
    try {
      const project = await dataSource.createProject(result.value);
      invalidate();
      setCreated(project);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The project could not be saved.");
    }
    setSaving(false);
  };

  return (
    <>
      <Button variant="color" size="icon" aria-label="Add project" title="Add project" onClick={() => close(true)}>
        <Icon icon={Plus} />
      </Button>
      <Modal
        open={open}
        onOpenChange={close}
        title={created ? "Install the tracker" : "Add project"}
        description={created ? `${created.name} is saved. Add this snippet to ${created.domain}.` : "A project is one website or app."}
      >
        {created ? (
          <div className="flex flex-col gap-3">
            <InstallSnippet projectId={created.id} />
            <div className="flex items-center gap-2 rounded-md border border-border p-3 text-sm" aria-live="polite">
              <Icon icon={check === "received" ? CircleCheck : CircleDashed} className={check === "received" ? "text-positive" : "text-text-3"} />
              <span className="flex-1 text-text-2">
                {check === "idle" && "Load your site once, then verify."}
                {check === "checking" && "Waiting for the first event."}
                {check === "received" && "First event received. The installation works."}
                {check === "none" && "No events yet. Check the snippet is on the page and the origin is in the allowed list, then try again."}
              </span>
              <Button
                size="sm"
                disabled={check === "checking"}
                onClick={() => void verify(created.id)}
              >
                Verify installation
              </Button>
            </div>
            <Button variant="primary" className="self-end" onClick={() => close(false)}>
              Open project
            </Button>
          </div>
        ) : (
          <form
            noValidate
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Field label="Name" error={errors.name} className="sm:col-span-2">
              {(p) => <Input {...p} value={form.name} onChange={set("name")} autoComplete="off" />}
            </Field>
            <Field label="Domain" error={errors.domain} hint="For example, example.com" className="sm:col-span-2">
              {(p) => (
                <Input
                  {...p}
                  value={form.domain}
                  onChange={set("domain")}
                  onBlur={() => {
                    const domain = normalizeDomain(form.domain);
                    if (domain && !form.origins) setForm({ ...form, domain, origins: `https://${domain}` });
                  }}
                  autoComplete="off"
                />
              )}
            </Field>
            <Field label="Time zone" error={errors.timezone}>
              {(p) => (
                <Select {...p} value={form.timezone} onChange={set("timezone")}>
                  {TIMEZONES.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Currency" error={errors.currency}>
              {(p) => (
                <Select {...p} value={form.currency} onChange={set("currency")}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Allowed origins" error={errors.origins} hint="Only these addresses may send events. Separate several with commas." className="sm:col-span-2">
              {(p) => <Input {...p} value={form.origins} onChange={set("origins")} placeholder="https://example.com" autoComplete="off" />}
            </Field>
            {failure && (
              <p role="alert" className="text-sm text-negative sm:col-span-2">
                {failure}
              </p>
            )}
            <Button type="submit" variant="primary" disabled={saving} className="justify-self-end sm:col-span-2">
              {saving ? "Saving" : "Create project"}
            </Button>
          </form>
        )}
      </Modal>
    </>
  );
}
