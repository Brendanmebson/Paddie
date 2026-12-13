"use client";

import { Check, Copy, PlugZap } from "lucide-react";
import { useState } from "react";
import { useCollection } from "@/lib/use-collection";
import { useDashboard } from "@/lib/state";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { EmptyState, Skeleton } from "../ui/panel";

const BASE_URL = process.env.NEXT_PUBLIC_PADDIE_URL ?? "https://paddie.example.com";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Where the tracker sends events. Without it the tracker assumes `/ingest` next to its own file.
const API = SUPABASE_URL ? `\n        data-api="${SUPABASE_URL}/functions/v1/paddie-ingest"` : "";

export const snippetFor = (key: string) =>
  `<script defer src="${BASE_URL}/paddie.js"\n        data-key="${key}"${API}\n        data-auto-clicks="true"\n        data-track-spa="true"></script>`;

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("copied");
        } catch {
          setState("failed");
        }
        setTimeout(() => setState("idle"), 2000);
      }}
    >
      <Icon icon={state === "copied" ? Check : Copy} />
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : label}</span>
    </Button>
  );
}

export function InstallSnippet({ projectId }: { projectId: string }) {
  const { items } = useCollection("keys", projectId);
  const key = items?.find((k) => !k.revokedAt)?.key;
  if (!items) return <Skeleton className="h-28 w-full" />;
  if (!key) return <p className="text-sm text-text-3">This project has no active write key. Create one in Settings.</p>;
  const snippet = snippetFor(key);
  return (
    <div className="w-full rounded-md border border-border bg-surface-2 text-left">
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-text" tabIndex={0}>
        <code>{snippet}</code>
      </pre>
      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
        <span className="text-xs text-text-3">Paste before the closing head tag.</span>
        <CopyButton text={snippet} label="Copy snippet" />
      </div>
    </div>
  );
}

/** Shown in place of a section when a project has never received an event. */
export function NoEvents() {
  const { project } = useDashboard();
  if (!project) return null;
  return (
    <div className="mx-auto max-w-2xl rounded-lg border border-border bg-surface p-4">
      <EmptyState icon={PlugZap} title={`Waiting for the first event from ${project.domain}`}>
        Add the snippet below to every page of the site, then load the site once. Figures appear here as soon as events arrive.
      </EmptyState>
      <InstallSnippet projectId={project.id} />
    </div>
  );
}
