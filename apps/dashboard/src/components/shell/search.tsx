"use client";

import { Command } from "cmdk";
import { Clock, FileText, LayoutGrid, Layers, Pin, PinOff, Search, Settings, Target, Waypoints, Zap, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { dataSource } from "@/data";
import { SECTIONS } from "@/lib/sections";
import { useDashboard } from "@/lib/state";
import { useCollection } from "@/lib/use-collection";
import { useData } from "@/lib/use-data";
import { Num } from "../data/num";
import { Button } from "../ui/button";
import { ProjectIcon } from "../data/project-icon";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";

type Result = { id: string; group: string; label: string; hint?: string; icon: LucideIcon; href: string; mark?: React.ReactNode };

const RECENT = "paddie.search.recent";
const PINNED = "paddie.search.pinned";

const readList = (key: string): string[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
  } catch {
    return [];
  }
};

export function GlobalSearch() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      const command = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
      if (command || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search (press / or Command K)"
        aria-keyshortcuts="/ Meta+K Control+K"
        className="flex h-8 w-8 shrink-0 items-center justify-center gap-2 rounded-md border border-border-strong/50 bg-surface-2 text-sm text-text-3 hover:bg-surface-3 md:w-full md:max-w-md md:justify-start md:px-2.5"
      >
        <Icon icon={Search} />
        <span className="hidden flex-1 text-left md:inline">Search projects, pages, sections</span>
        <kbd className="hidden rounded-sm border border-border bg-surface px-1.5 font-sans text-xs md:inline">/</kbd>
      </button>
      <Modal open={open} onOpenChange={setOpen} title="Search" variant="command">
        {open && <Palette close={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

function Palette({ close }: { close: () => void }) {
  const router = useRouter();
  const { projects, projectId, query, key, version, href } = useDashboard();
  const [text, setText] = useState("");
  const [highlighted, setHighlighted] = useState("");
  const [recent, setRecent] = useState<string[]>(() => readList(RECENT));
  const [pinned, setPinned] = useState<string[]>(() => readList(PINNED));

  const index = useData(`search|${projectId}`, () => dataSource.searchIndex(projectId), version);
  const goals = useCollection("goals").items;
  const reports = useCollection("reports").items;
  const dashboards = useCollection("dashboards").items;
  const pages = useData(`search-pages|${key}`, () => dataSource.pages({ ...query, filters: {} }), version);

  const results: Result[] = [
    { id: "project:all", group: "Projects", label: "All projects", icon: Layers, href: href("/overview", { project: "all" }) },
    ...(projects ?? []).map((p) => ({ id: `project:${p.id}`, group: "Projects", label: p.name, hint: p.domain, icon: Layers, mark: <ProjectIcon project={p} />, href: href("/overview", { project: p.id }) })),
    ...SECTIONS.map((s) => ({ id: `section:${s.slug}`, group: "Sections", label: s.label, icon: s.icon, href: href(`/${s.slug}`) })),
    ...SECTIONS.flatMap((s) =>
      (s.anchors ?? []).map(([id, label]) => ({
        id: `section:${s.slug}#${id}`,
        group: s.slug === "settings" ? "Settings" : "Sections",
        label,
        hint: s.label,
        icon: s.slug === "settings" ? Settings : s.icon,
        href: `${href(`/${s.slug}`)}#${id}`,
      })),
    ),
    ...(index?.paths ?? []).map((path) => ({ id: `page:${path}`, group: "Pages", label: path, icon: Waypoints, href: href("/behavior", { filters: { path } }) })),
    ...(index?.events ?? []).map((name) => ({ id: `event:${name}`, group: "Events", label: name, icon: Zap, href: href("/behavior", { filters: { event: name } }) })),
    ...(goals ?? []).map((g) => ({ id: `goal:${g.id}`, group: "Goals", label: g.name, hint: g.match, icon: Target, href: `${href("/conversions")}#goals` })),
    ...(reports ?? []).map((r) => ({ id: `report:${r.id}`, group: "Reports", label: r.name, icon: FileText, href: `${href("/reports")}#saved` })),
    ...(dashboards ?? []).map((d) => ({ id: `dashboard:${d.id}`, group: "Dashboards", label: d.name, icon: LayoutGrid, href: href("/dashboards") })),
  ];

  const byId = new Map(results.map((r) => [r.id, r]));
  const idle = text.trim() === "";
  const shortcuts = (ids: string[], group: string, icon: LucideIcon) =>
    ids.flatMap((id) => {
      const found = byId.get(id);
      return found ? [{ ...found, id: `${group}|${id}`, group, icon }] : [];
    });
  const shown = idle
    ? [...shortcuts(pinned, "Pinned", Pin), ...shortcuts(recent.filter((id) => !pinned.includes(id)), "Recent", Clock), ...results.filter((r) => r.group === "Projects" || r.id.startsWith("section:") && !r.id.includes("#"))]
    : results;
  const groups = [...new Set(shown.map((r) => r.group))];
  const realId = (id: string) => id.slice(id.indexOf("|") + 1);
  const target = byId.get(realId(highlighted));
  const isPinned = target ? pinned.includes(target.id) : false;
  const stats = text.startsWith("/") ? pages?.find((p) => p.path === text.trim()) : undefined;

  const go = (result: Result) => {
    const id = realId(result.id);
    const next = [id, ...recent.filter((r) => r !== id)].slice(0, 5);
    setRecent(next);
    localStorage.setItem(RECENT, JSON.stringify(next));
    close();
    router.push(result.href);
  };

  const togglePin = () => {
    if (!target) return;
    const next = isPinned ? pinned.filter((p) => p !== target.id) : [...pinned, target.id];
    setPinned(next);
    localStorage.setItem(PINNED, JSON.stringify(next));
  };

  return (
    <Command
      label="Search PADDIE"
      value={highlighted}
      onValueChange={setHighlighted}
      filter={(value, search, keywords) => ((keywords?.join(" ") ?? value).toLowerCase().includes(search.toLowerCase().trim()) ? 1 : 0)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          togglePin();
        }
      }}
    >
      <div className="flex items-center gap-2 border-b border-border px-3">
        <Icon icon={Search} className="text-text-3" />
        <Command.Input
          value={text}
          onValueChange={setText}
          placeholder="Search, or type a path such as /pricing"
          className="h-11 w-full bg-transparent text-base outline-none placeholder:text-text-3"
        />
      </div>
      {stats && (
        <dl className="grid grid-cols-4 gap-px border-b border-border bg-border" aria-label={`Statistics for ${stats.path}`}>
          {(
            [
              ["Views", stats.views, "count"],
              ["Visitors", stats.visitors, "count"],
              ["Avg. time", stats.avgTime, "duration"],
              ["Bounce rate", stats.bounceRate, "percent"],
            ] as const
          ).map(([label, value, kind]) => (
            <div key={label} className="bg-surface-2 px-3 py-2">
              <dt className="text-xs text-text-3">{label}</dt>
              <dd className="text-lg font-semibold">
                <Num value={value} kind={kind} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      <Command.List className="max-h-[50vh] overflow-y-auto p-1">
        <Command.Empty className="px-3 py-8 text-center text-sm text-text-3">Nothing matches that search.</Command.Empty>
        {groups.map((group) => (
          <Command.Group key={group} heading={group} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-text-3">
            {shown
              .filter((r) => r.group === group)
              .map((r) => (
                <Command.Item
                  key={r.id}
                  value={r.id}
                  keywords={[r.label, r.hint ?? "", r.group]}
                  onSelect={() => go(r)}
                  className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm data-[selected=true]:bg-surface-3"
                >
                  {r.mark ?? <Icon icon={r.icon} className="text-text-3" />}
                  <span className="truncate">{r.label}</span>
                  {r.hint && <span className="ml-auto truncate text-xs text-text-3">{r.hint}</span>}
                </Command.Item>
              ))}
          </Command.Group>
        ))}
      </Command.List>
      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-xs text-text-3">
        <span>Arrows to move, Enter to open, Shift+Enter to pin</span>
        <Button variant="ghost" size="sm" disabled={!target} onClick={togglePin}>
          <Icon icon={isPinned ? PinOff : Pin} />
          {isPinned ? "Unpin" : "Pin"}
        </Button>
      </div>
    </Command>
  );
}
