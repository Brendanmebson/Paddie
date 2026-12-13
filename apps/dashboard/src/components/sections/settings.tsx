"use client";

import { Download, KeyRound, Plus, RefreshCw, Settings as SettingsIcon, Trash2 } from "lucide-react";
import { useState } from "react";
import { dataSource } from "@/data";
import { newWriteKey } from "@/lib/keys";
import type { Project, WriteKey } from "@/data/types";
import { downloadFile, fileSlug, toCsv } from "@/lib/csv";
import { formatDate } from "@/lib/dates";
import { useDashboard } from "@/lib/state";
import { newId, useCollection } from "@/lib/use-collection";
import { validateProject, type ProjectErrors } from "@/lib/validate";
import { DataTable } from "../data/data-table";
import { CopyButton, InstallSnippet } from "../data/install-snippet";
import { CURRENCIES, TIMEZONES } from "../shell/add-project";
import { Button } from "../ui/button";
import { Field, Input, Select, Switch } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";
import { Badge, EmptyState, Panel, Skeleton } from "../ui/panel";

export function Settings() {
  const { project } = useDashboard();
  if (!project) {
    return (
      <Panel title="Settings">
        <EmptyState icon={SettingsIcon} title="Choose a project">
          Settings belong to one project. Pick it from the selector at the top left.
        </EmptyState>
      </Panel>
    );
  }
  // Remounting on project change resets every form to that project's values.
  return <ProjectSettings key={project.id} project={project} />;
}

function ProjectSettings({ project }: { project: Project }) {
  return (
    <>
      <GeneralForm project={project} />
      <Panel id="install" title="Install snippet">
        <InstallSnippet projectId={project.id} />
      </Panel>
      <Keys project={project} />
      <Privacy project={project} />
      <Members project={project} />
      <DataControls project={project} />
    </>
  );
}

function GeneralForm({ project }: { project: Project }) {
  const { projects, invalidate } = useDashboard();
  const [form, setForm] = useState({ name: project.name, domain: project.domain, timezone: project.timezone, currency: project.currency, origins: project.allowedOrigins.join(", ") });
  const [errors, setErrors] = useState<ProjectErrors>({});
  const [saved, setSaved] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setSaved(false);
    setForm({ ...form, [key]: e.target.value });
  };

  return (
    <Panel id="project" title="Project" subtitle={`Plan: ${project.plan}`}>
      <form
        noValidate
        className="grid max-w-3xl gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = validateProject(form, projects?.filter((p) => p.id !== project.id).map((p) => p.domain) ?? []);
          setErrors(result.ok ? {} : result.errors);
          if (!result.ok) return;
          await dataSource.updateProject(project.id, result.value);
          invalidate();
          setSaved(true);
        }}
      >
        <Field label="Name" error={errors.name}>{(p) => <Input {...p} value={form.name} onChange={set("name")} />}</Field>
        <Field label="Domain" error={errors.domain}>{(p) => <Input {...p} value={form.domain} onChange={set("domain")} />}</Field>
        <Field label="Time zone" error={errors.timezone}>
          {(p) => (
            <Select {...p} value={form.timezone} onChange={set("timezone")}>
              {TIMEZONES.map((z) => <option key={z}>{z}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Currency" error={errors.currency}>
          {(p) => (
            <Select {...p} value={form.currency} onChange={set("currency")}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Allowed origins" error={errors.origins} hint="Separate several with commas." className="sm:col-span-2">
          {(p) => <Input {...p} value={form.origins} onChange={set("origins")} />}
        </Field>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" variant="primary">Save changes</Button>
          <span role="status" className="text-sm text-positive">{saved ? "Saved." : ""}</span>
        </div>
      </form>
    </Panel>
  );
}

function Keys({ project }: { project: Project }) {
  const { timezone, invalidate } = useDashboard();
  const keys = useCollection("keys", project.id);
  const [confirm, setConfirm] = useState<{ key: WriteKey; rotate: boolean } | null>(null);
  const create = async () => {
    const id = newId("key");
    await keys.save({ id, projectId: project.id, key: newWriteKey(), createdAt: Date.now(), revokedAt: null });
  };
  return (
    <Panel
      id="keys"
      title="Write keys"
      subtitle="Public by design. A key can only send events for this project."
      actions={
        <Button size="sm" onClick={() => void create()}>
          <Icon icon={Plus} />
          Create key
        </Button>
      }
    >
      <DataTable
        label="Write keys"
        searchable={false}
        rows={keys.items && [...keys.items].sort((a, b) => b.createdAt - a.createdAt)}
        rowKey={(r) => r.id}
        empty={
          <EmptyState icon={KeyRound} title="No write keys">
            Without a key the site cannot send events. Create one and update the snippet.
          </EmptyState>
        }
        columns={[
          { header: "Key", value: (r) => r.key, cell: (r) => <span className="font-mono text-xs">{r.key}</span> },
          { header: "Status", value: (r) => (r.revokedAt ? "Revoked" : "Active"), cell: (r) => <Badge tone={r.revokedAt ? "neutral" : "positive"}>{r.revokedAt ? "Revoked" : "Active"}</Badge> },
          { header: "Created", numeric: true, value: (r) => r.createdAt, cell: (r) => formatDate(r.createdAt, timezone) },
          {
            header: "Actions",
            numeric: true,
            actions: true,
            value: () => "",
            cell: (r) =>
              r.revokedAt ? (
                <span className="text-xs text-text-3">Revoked {formatDate(r.revokedAt, timezone)}</span>
              ) : (
                <span className="inline-flex gap-1">
                  <CopyButton text={r.key} />
                  <Button size="sm" onClick={() => setConfirm({ key: r, rotate: true })}>
                    <Icon icon={RefreshCw} />
                    Rotate
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setConfirm({ key: r, rotate: false })}>Revoke</Button>
                </span>
              ),
          },
        ]}
      />
      <Modal
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.rotate ? "Rotate this key?" : "Revoke this key?"}
        description={confirm?.rotate ? "A new key is created and this one stops working. Update the snippet on your site." : "Events sent with this key will be rejected. This cannot be undone."}
      >
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirm) return;
              setConfirm(null);
              if (confirm.rotate) await create();
              await keys.save({ ...confirm.key, revokedAt: Date.now() });
              invalidate();
            }}
          >
            {confirm?.rotate ? "Rotate key" : "Revoke key"}
          </Button>
        </div>
      </Modal>
    </Panel>
  );
}

function Privacy({ project }: { project: Project }) {
  const { invalidate } = useDashboard();
  const privacy = useCollection("privacy", project.id);
  const current = privacy.items?.[0];
  return (
    <Panel id="privacy" title="Privacy and retention" subtitle="Cookieless by default. IP addresses are never stored.">
      {!current ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="flex flex-col gap-3">
          <Switch label="Respect Do Not Track and Global Privacy Control" checked={current.respectDnt} onChange={(respectDnt) => void privacy.save({ ...current, respectDnt })} />
          <Switch label="Consent mode: hold events until the site reports consent" checked={current.consentMode} onChange={(consentMode) => void privacy.save({ ...current, consentMode })} />
          <Switch label="Recognize returning visitors with a random id in local storage" checked={current.returningUsers} onChange={(returningUsers) => void privacy.save({ ...current, returningUsers })} />
          <Field label="Keep raw data for" className="w-48" hint="Older data is deleted automatically.">
            {(p) => (
              <Select
                {...p}
                value={String(project.retentionDays)}
                onChange={async (e) => {
                  await dataSource.updateProject(project.id, { retentionDays: Number(e.target.value) });
                  invalidate();
                }}
              >
                <option value="90">90 days</option>
                <option value="180">6 months</option>
                <option value="395">13 months</option>
                <option value="760">25 months</option>
              </Select>
            )}
          </Field>
        </div>
      )}
    </Panel>
  );
}

function Members({ project }: { project: Project }) {
  const members = useCollection("members", project.id);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("viewer");
  const [error, setError] = useState("");
  return (
    <Panel id="members" title="Members and roles" subtitle="Invitations are sent once sign-in is connected">
      <DataTable
        label="Members"
        searchable={false}
        rows={members.items}
        rowKey={(r) => r.id}
        columns={[
          { header: "Email", value: (r) => r.email },
          { header: "Role", value: (r) => r.role, cell: (r) => <Badge>{r.role}</Badge> },
          {
            header: "Remove",
            numeric: true,
            actions: true,
            value: () => "",
            cell: (r) =>
              r.role !== "owner" && (
                <Button variant="ghost" size="icon" className="size-6" aria-label={`Remove ${r.email}`} onClick={() => void members.remove(r.id)}>
                  <Icon icon={Trash2} />
                </Button>
              ),
          },
        ]}
      />
      <form
        noValidate
        className="mt-3 flex flex-wrap items-start gap-2 border-t border-border pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter an email address.");
          if (members.items?.some((m) => m.email === email.toLowerCase())) return setError("That person already has access.");
          setError("");
          void members.save({ id: newId("member"), projectId: project.id, email: email.toLowerCase(), role });
          setEmail("");
        }}
      >
        <Field label="Email" error={error || undefined} className="w-64">{(p) => <Input {...p} value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Role">
          {(p) => (
            <Select {...p} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </Select>
          )}
        </Field>
        <Button type="submit" className="mt-5">Add member</Button>
      </form>
    </Panel>
  );
}

function DataControls({ project }: { project: Project }) {
  const { invalidate } = useDashboard();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const exportAs = async (format: "csv" | "json") => {
    const data = await dataSource.exportData(project.id);
    const name = `${fileSlug(project.name)}-sessions.${format}`;
    if (format === "csv") downloadFile(name, toCsv(data.header, data.rows), "text/csv");
    else downloadFile(name, JSON.stringify(data.rows.map((row) => Object.fromEntries(data.header.map((h, i) => [h, row[i]]))), null, 2), "application/json");
  };
  return (
    <Panel id="data" title="Data export and deletion">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void exportAs("csv")}>
          <Icon icon={Download} />
          Export last 30 days as CSV
        </Button>
        <Button onClick={() => void exportAs("json")}>
          <Icon icon={Download} />
          Export last 30 days as JSON
        </Button>
        <Button variant="danger" className="ml-auto" onClick={() => { setTyped(""); setConfirming(true); }}>
          Delete project data
        </Button>
      </div>
      <Modal open={confirming} onOpenChange={setConfirming} title="Delete all data for this project?" description="Every session and event is removed. Settings and keys stay. This cannot be undone.">
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (typed !== project.name) return;
            await dataSource.deleteProjectData(project.id);
            setConfirming(false);
            invalidate();
          }}
        >
          <Field label={`Type ${project.name} to confirm`}>{(p) => <Input {...p} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}</Field>
          <Button type="submit" variant="danger" disabled={typed !== project.name} className="self-end">Delete data</Button>
        </form>
      </Modal>
    </Panel>
  );
}
