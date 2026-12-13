"use client";

import { Check, ChevronsUpDown, Layers, Search } from "lucide-react";
import { Command } from "cmdk";
import { useEffect, useState } from "react";
import { dataSource } from "@/data";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/overlay";

const Favicon = ({ name }: { name: string }) => (
  <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-surface-3 text-xs font-semibold text-text-2">
    {name.charAt(0).toUpperCase()}
  </span>
);

function Live({ value }: { value: number }) {
  return (
    <span className="num ml-auto flex items-center gap-1.5 text-xs text-text-3">
      <span aria-hidden className={`size-1.5 rounded-full ${value ? "bg-positive" : "bg-border-strong"}`} />
      {value}
      <span className="sr-only"> active visitors</span>
    </span>
  );
}

export function ProjectSelector() {
  const { projects, project, projectId, update, version } = useDashboard();
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 15_000);
    return () => clearInterval(timer);
  }, []);
  const live = useData("live", () => dataSource.liveVisitors(), version + tick);

  const choose = (id: string) => {
    setOpen(false);
    update({ project: id });
  };
  const name = project?.name ?? (projectId === "all" ? "All projects" : "Loading");
  const count = (id: string) => live?.[id] ?? 0;
  const total = Object.values(live ?? {}).reduce((a, b) => a + b, 0);
  const item = "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm data-[selected=true]:bg-surface-3";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="w-full justify-between px-2 text-text" aria-label={`Project: ${name}. Change project.`}>
          <span className="flex min-w-0 items-center gap-2">
            {project ? <Favicon name={project.name} /> : <Icon icon={Layers} />}
            <span className="truncate text-base font-semibold">{name}</span>
          </span>
          <Icon icon={ChevronsUpDown} className="text-text-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <Command label="Projects">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Icon icon={Search} className="text-text-3" />
            <Command.Input placeholder="Filter projects" className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-text-3" />
          </div>
          <Command.List className="max-h-72 overflow-y-auto p-1">
            <Command.Empty className="px-2 py-4 text-center text-sm text-text-3">No project matches.</Command.Empty>
            <Command.Item value="All projects" onSelect={() => choose("all")} className={item}>
              <Icon icon={Layers} className="mx-0.5" />
              All projects
              {projectId === "all" && <Icon icon={Check} className="text-accent" />}
              <Live value={total} />
            </Command.Item>
            {projects?.map((p) => (
              <Command.Item key={p.id} value={`${p.name} ${p.domain}`} onSelect={() => choose(p.id)} className={item}>
                <Favicon name={p.name} />
                <span className="min-w-0">
                  <span className="block truncate">{p.name}</span>
                  <span className="block truncate text-xs text-text-3">{p.domain}</span>
                </span>
                {p.id === projectId && <Icon icon={Check} className="text-accent" />}
                <Live value={count(p.id)} />
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
