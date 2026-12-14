"use client";

import { Copy, Globe, Trash2, Users } from "lucide-react";
import { useState } from "react";
import { dataSource } from "@/data";
import type { Member } from "@/data/types";
import { formatDate } from "@/lib/dates";
import { useDashboard } from "@/lib/state";
import { LIVE } from "@/lib/supabase/env";
import { useData } from "@/lib/use-data";
import { DataTable } from "../data/data-table";
import { Button } from "../ui/button";
import { Field, Input, Select } from "../ui/field";
import { Icon } from "../ui/icon";
import { Badge, EmptyState, Panel } from "../ui/panel";
import { isEmail } from "./schedule";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "That did not work.");

function LinkBox({ label, link }: { label: string; link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Field label={label}>
      {(p) => (
        <div className="flex gap-2">
          <Input {...p} readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
          <Button onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}>
            <Icon icon={Copy} />
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
    </Field>
  );
}

export function Team() {
  const { projectId } = useDashboard();
  if (!LIVE || !projectId || projectId === "all") {
    return (
      <Panel title="Team and sharing">
        <EmptyState icon={Users} title={LIVE ? "Choose a project" : "Works with your own data"}>
          {LIVE ? "Members and the public page belong to one project." : "Invitations and public pages need real accounts, so the demo has none."}
        </EmptyState>
      </Panel>
    );
  }
  return <ProjectTeam key={projectId} projectId={projectId} />;
}

function ProjectTeam({ projectId }: { projectId: string }) {
  const { version, invalidate, timezone } = useDashboard();
  const members = useData(`members|${projectId}`, () => dataSource.members(projectId), version);
  const owner = members?.some((m) => m.self && m.role === "owner") ?? false;
  const invitations = useData(owner ? `invitations|${projectId}` : null, () => dataSource.invitations(projectId), version);
  const share = useData(owner ? `share|${projectId}` : null, async () => ({ token: await dataSource.shareToken(projectId) }), version);
  const [draft, setDraft] = useState({ email: "", role: "viewer" as "editor" | "viewer" });
  const [link, setLink] = useState<{ email: string; url: string }>();
  const [error, setError] = useState<{ email?: string; action?: string }>({});

  const run = (action: () => Promise<unknown>) => {
    setError({});
    action().then(invalidate, (failure) => setError({ action: messageOf(failure) }));
  };

  return (
    <>
      {error.action && <p role="alert" className="text-sm text-negative">{error.action}</p>}
      <Panel id="members" title="Members" subtitle="Editors can change goals, reports, alerts and monitoring. Viewers can only look.">
        <DataTable
          label="Members"
          searchable={false}
          rows={members}
          rowKey={(m) => m.id}
          columns={[
            { header: "Email", value: (m) => m.email },
            {
              header: "Role",
              value: (m: Member) => m.role,
              cell: (m) =>
                owner && m.role !== "owner" ? (
                  <Select aria-label={`Role of ${m.email}`} value={m.role} onChange={(e) => run(() => dataSource.setRole(projectId, m.id, e.target.value as "editor" | "viewer"))}>
                    <option value="viewer">viewer</option>
                    <option value="editor">editor</option>
                  </Select>
                ) : (
                  <Badge>{m.role}</Badge>
                ),
            },
            {
              header: "Remove",
              numeric: true,
              actions: true,
              value: () => "",
              cell: (m) =>
                owner && m.role !== "owner" && (
                  <Button variant="ghost" size="icon" className="size-6" aria-label={`Remove ${m.email}`} onClick={() => confirm(`Remove ${m.email} from this project?`) && run(() => dataSource.removeMember(projectId, m.id))}>
                    <Icon icon={Trash2} />
                  </Button>
                ),
            },
          ]}
        />
        {owner && (
          <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3">
            {Boolean(invitations?.length) && (
              <ul className="divide-y divide-border text-sm" aria-label="Pending invitations">
                {invitations!.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span>{i.email}</span>
                    <Badge>{i.role}</Badge>
                    <span className="text-xs text-text-3">Invited, link expires {formatDate(i.expiresAt, timezone)}</span>
                    <Button variant="ghost" size="sm" className="ml-auto" aria-label={`Cancel invitation for ${i.email}`} onClick={() => run(() => dataSource.cancelInvitation(i.id))}>
                      Cancel
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form
              noValidate
              aria-label="Invite someone"
              className="flex flex-wrap items-start gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const email = draft.email.trim().toLowerCase();
                if (!isEmail(email)) return setError({ email: "Enter an email address." });
                if (members?.some((m) => m.email.toLowerCase() === email)) return setError({ email: "That person already has access." });
                setLink(undefined);
                run(async () => {
                  const token = await dataSource.invite(projectId, email, draft.role);
                  setLink({ email, url: `${window.location.origin}/invite/${token}` });
                  setDraft({ ...draft, email: "" });
                });
              }}
            >
              <Field label="Email" error={error.email} className="w-64">
                {(p) => <Input {...p} type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />}
              </Field>
              <Field label="Role">
                {(p) => (
                  <Select {...p} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as typeof draft.role })}>
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                  </Select>
                )}
              </Field>
              <Button type="submit" variant="primary" className="mt-5">Create invitation</Button>
            </form>
            {link && (
              <div role="status" className="flex flex-col gap-1">
                <LinkBox label={`Invitation link for ${link.email}`} link={link.url} />
                <p className="text-xs text-text-3">Send it to them yourself. It works once, for that address, for 7 days, and is not shown again.</p>
              </div>
            )}
          </div>
        )}
      </Panel>
      {owner && (
        <Panel id="public" title="Public page" subtitle="A read-only summary anyone with the link can open: totals, top pages, sources, countries and devices">
          {share?.token ? (
            <div className="flex flex-col gap-3">
              <LinkBox label="Public link" link={`${typeof window === "undefined" ? "" : window.location.origin}/share/${share.token}`} />
              <Button variant="danger" className="self-start" onClick={() => confirm("Stop sharing? The link will stop working.") && run(() => dataSource.unshare(projectId))}>
                Stop sharing
              </Button>
            </div>
          ) : (
            <Button onClick={() => run(() => dataSource.share(projectId))}>
              <Icon icon={Globe} />
              Create public link
            </Button>
          )}
        </Panel>
      )}
    </>
  );
}
