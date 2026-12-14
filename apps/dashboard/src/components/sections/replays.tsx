"use client";

import { Pause, Play, Trash2, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { dataSource } from "@/data";
import type { Replay } from "@/data/types";
import { formatDateTime } from "@/lib/dates";
import { formatDuration } from "@/lib/format";
import { useDashboard } from "@/lib/state";
import { LIVE, SUPABASE_URL } from "@/lib/supabase/env";
import { useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { CopyButton } from "../data/install-snippet";
import { DataTable } from "../data/data-table";
import { Button } from "../ui/button";
import { Select, Switch } from "../ui/field";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";
import { EmptyState, Panel } from "../ui/panel";
import "./replay.css";

const BASE_URL = process.env.NEXT_PUBLIC_PADDIE_URL ?? "https://paddie.example.com";
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "That did not work.");
const size = (bytes: number) => (bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export function Replays() {
  const { projectId } = useDashboard();
  if (!LIVE || !projectId || projectId === "all") {
    return (
      <Panel title="Replays">
        <EmptyState icon={Video} title={LIVE ? "Choose a project" : "Works with your own data"}>
          {LIVE ? "Recordings belong to one project." : "Session replay records real visits, so the demo has none."}
        </EmptyState>
      </Panel>
    );
  }
  return <ProjectReplays key={projectId} projectId={projectId} />;
}

function ProjectReplays({ projectId }: { projectId: string }) {
  const { project, timezone, version, invalidate } = useDashboard();
  const replays = useData(`replays|${projectId}`, () => dataSource.replays(projectId), version);
  const keys = useCollection("keys", projectId);
  const [watching, setWatching] = useState<Replay | null>(null);
  const [error, setError] = useState("");
  const key = keys.items?.find((k) => !k.revokedAt)?.key;
  const snippet = key && `<script defer src="${BASE_URL}/paddie-replay.js"\n        data-key="${key}"\n        data-api="${SUPABASE_URL}/functions/v1/paddie-replay"></script>`;
  const run = (action: () => Promise<unknown>) => {
    setError("");
    action().then(invalidate, (failure) => setError(messageOf(failure)));
  };

  return (
    <>
      <Panel title="Recording" subtitle="Text and fields are masked, and images are left out, before anything leaves the visitor's browser">
        <div className="flex flex-col gap-3 text-sm">
          <Switch label={project?.replay ? "Recording is on" : "Recording is off"} checked={Boolean(project?.replay)} onChange={(replay) => run(() => dataSource.updateProject(projectId, { replay }))} />
          {error && <p role="alert" className="text-negative">{error}</p>}
          {project?.replay && snippet && (
            <>
              <p>Add this after the tracking snippet. To show the text of a part that holds nothing personal, give it the attribute data-paddie-unmask.</p>
              <pre className="overflow-x-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-xs" tabIndex={0} aria-label="Replay snippet">{snippet}</pre>
              <div><CopyButton text={snippet} /></div>
              <p className="text-text-3">Recordings are kept for 14 days, up to 100 MB for a project. Say in your privacy notice that visits are recorded.</p>
            </>
          )}
        </div>
      </Panel>
      <Panel title="Recordings" subtitle="The latest 100">
        <DataTable
          label="Recordings"
          rows={replays}
          rowKey={(r) => r.id}
          onSelect={setWatching}
          empty={
            <EmptyState icon={Video} title="No recordings">
              Switch recording on and add the snippet. A visit appears here a few seconds after it starts.
            </EmptyState>
          }
          columns={[
            { header: "Started", value: (r) => r.startedAt, cell: (r) => formatDateTime(r.startedAt, timezone) },
            { header: "Length", numeric: true, value: (r) => r.lastAt - r.startedAt, cell: (r) => formatDuration((r.lastAt - r.startedAt) / 1000) },
            { header: "Entry page", value: (r) => r.entryPath ?? "" },
            { header: "Country", value: (r) => r.country ?? "" },
            { header: "Device", value: (r) => [r.device, r.browser].filter(Boolean).join(", ") },
            { header: "Size", numeric: true, value: (r) => r.bytes, cell: (r) => size(r.bytes) },
            {
              header: "Delete",
              numeric: true,
              actions: true,
              value: () => "",
              cell: (r) => (
                <Button variant="ghost" size="icon" className="size-6" aria-label="Delete recording" onClick={() => confirm("Delete this recording?") && run(() => dataSource.deleteReplay(r.id))}>
                  <Icon icon={Trash2} />
                </Button>
              ),
            },
          ]}
        />
      </Panel>
      <Modal open={watching !== null} onOpenChange={(open) => !open && setWatching(null)} title="Recording" description={watching?.entryPath ?? undefined} className="w-[min(64rem,calc(100vw-2rem))]">
        {watching && <Player id={watching.id} />}
      </Modal>
    </>
  );
}

type Controls = { play: (at?: number) => void; pause: () => void; setConfig: (config: { speed: number }) => void; getCurrentTime: () => number };

function Player({ id }: { id: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const controls = useRef<Controls>(null);
  const [total, setTotal] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    let timer = 0;
    const box = stage.current!;
    (async () => {
      const [events, { Replayer }] = await Promise.all([dataSource.replayEvents(id), import("@rrweb/replay")]);
      if (!live) return;
      // A full picture of the page is needed before anything can be shown.
      if (events.length < 2 || !events.some((e) => e.type === 2)) return setError("This recording is too short to play.");
      // Scripts in the recorded page never run: the frame it is drawn in does not allow them.
      const replayer = new Replayer(events as ConstructorParameters<typeof Replayer>[0], { root: box, skipInactive: true, showWarning: false, mouseTail: false });
      const fit = (width: number, height: number) => {
        const scale = Math.min(1, box.clientWidth / width);
        const wrapper = box.querySelector<HTMLElement>(".replayer-wrapper");
        if (wrapper) wrapper.style.transform = `scale(${scale})`;
        box.style.height = `${height * scale}px`;
      };
      replayer.on("resize", (size) => fit((size as { width: number }).width, (size as { height: number }).height));
      replayer.on("finish", () => setPlaying(false));
      const meta = events.find((e) => e.type === 4)?.data as { width: number; height: number } | undefined;
      if (meta) fit(meta.width, meta.height);
      controls.current = replayer as unknown as Controls;
      setTotal(replayer.getMetaData().totalTime);
      replayer.play();
      setPlaying(true);
      timer = window.setInterval(() => setAt(replayer.getCurrentTime()), 200);
    })().catch((failure) => live && setError(messageOf(failure)));
    return () => {
      live = false;
      clearInterval(timer);
      controls.current?.pause();
      controls.current = null;
      box.replaceChildren();
    };
  }, [id]);

  const shown = Math.min(at, total);
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
      {error && <p role="alert" className="text-sm text-negative">{error}</p>}
      {!error && !total && <p role="status" className="text-sm text-text-3">Loading the recording</p>}
      <div ref={stage} className="replay-stage rounded-md border border-border" />
      {total > 0 && (
        <div className="flex items-center gap-2 text-sm">
          <Button
            size="icon"
            aria-label={playing ? "Pause" : "Play"}
            onClick={() => {
              if (playing) controls.current?.pause();
              else controls.current?.play(at >= total ? 0 : at);
              setPlaying(!playing);
            }}
          >
            <Icon icon={playing ? Pause : Play} />
          </Button>
          <input
            type="range"
            aria-label="Position in the recording"
            className="min-w-0 flex-1"
            min={0}
            max={total}
            value={shown}
            onChange={(e) => {
              const next = Number(e.target.value);
              setAt(next);
              controls.current?.play(next);
              if (!playing) controls.current?.pause();
            }}
          />
          <span className="num text-text-3">
            {formatDuration(shown / 1000)} of {formatDuration(total / 1000)}
          </span>
          <Select
            aria-label="Speed"
            value={speed}
            onChange={(e) => {
              setSpeed(Number(e.target.value));
              controls.current?.setConfig({ speed: Number(e.target.value) });
            }}
          >
            {[1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}x</option>)}
          </Select>
        </div>
      )}
    </div>
  );
}
