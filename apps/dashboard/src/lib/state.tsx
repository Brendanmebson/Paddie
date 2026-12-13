"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { dataSource } from "@/data";
import type { Filters, Project, Query } from "@/data/types";
import { PRESET_LABELS, comparisonRange, formatRange, resolveRange, type CompareMode, type RangePreset } from "./dates";
import { useData } from "./use-data";

export const FILTER_KEYS = ["country", "device", "browser", "channel", "campaign", "path", "event", "plan"] as const;

export type Patch = {
  project?: string;
  range?: RangePreset;
  from?: string;
  to?: string;
  compare?: CompareMode;
  filters?: Filters;
};

type Dashboard = {
  projects: Project[] | undefined;
  /** Null for the combined view. */
  project: Project | null;
  projectId: string;
  preset: RangePreset;
  custom: { from: string; to: string };
  compare: CompareMode;
  query: Query;
  timezone: string;
  currency: string;
  rangeLabel: string;
  compareLabel: string;
  /** Changes whenever the query does; use it as the base of a data key. */
  key: string;
  version: number;
  invalidate: () => void;
  update: (patch: Patch) => void;
  /** A link to another section that keeps the current project and range. */
  href: (path: string, patch?: Patch) => string;
};

const Context = createContext<Dashboard | null>(null);

const currentMinute = () => Math.floor(Date.now() / 60_000);

export function useDashboard(): Dashboard {
  const value = useContext(Context);
  if (!value) throw new Error("useDashboard must be used inside DashboardProvider");
  return value;
}

function apply(current: URLSearchParams, patch: Patch): URLSearchParams {
  const next = new URLSearchParams(current);
  if (patch.project !== undefined) {
    next.set("project", patch.project);
    // Filter values such as paths belong to one project.
    for (const k of FILTER_KEYS) next.delete(k);
  }
  if (patch.range !== undefined) {
    next.set("range", patch.range);
    if (patch.range !== "custom") {
      next.delete("from");
      next.delete("to");
    }
  }
  if (patch.from !== undefined) next.set("from", patch.from);
  if (patch.to !== undefined) next.set("to", patch.to);
  if (patch.compare !== undefined) next.set("compare", patch.compare);
  if (patch.filters !== undefined) {
    for (const k of FILTER_KEYS) {
      const value = patch.filters[k];
      if (value) next.set(k, value);
      else next.delete(k);
    }
  }
  return next;
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [version, setVersion] = useState(0);
  const invalidate = useCallback(() => setVersion((v) => v + 1), []);

  const projects = useData("projects", () => dataSource.listProjects(), version);

  const search = params.toString();
  // The end of the range advances to the current minute on each navigation, not while reading a page.
  const [stamp, setStamp] = useState(() => ({ search, minute: currentMinute() }));
  if (stamp.search !== search) setStamp({ search, minute: currentMinute() });
  const { minute } = stamp;

  const requested = params.get("project");
  const fallback = projects?.[0]?.id ?? "";
  const projectId = requested === "all" || projects?.some((p) => p.id === requested) ? (requested as string) : fallback;
  const project = projects?.find((p) => p.id === projectId) ?? null;
  const timezone = project?.timezone ?? "UTC";

  const presetParam = params.get("range") as RangePreset | null;
  const preset: RangePreset = presetParam && presetParam in PRESET_LABELS ? presetParam : "30d";
  const compareParam = params.get("compare");
  const compare: CompareMode = compareParam === "previous" || compareParam === "year" ? compareParam : "off";
  const customFrom = params.get("from") ?? "";
  const customTo = params.get("to") ?? "";
  const filterKey = FILTER_KEYS.map((k) => params.get(k) ?? "").join("\u0000");

  const query = useMemo<Query>(() => {
    const range = resolveRange(preset, (minute + 1) * 60_000 - 1, timezone, { from: customFrom, to: customTo });
    const values = filterKey.split("\u0000");
    const filters = Object.fromEntries(FILTER_KEYS.map((k, i) => [k, values[i]]).filter(([, v]) => v)) as Filters;
    return { projectId, ...range, filters };
  }, [preset, minute, timezone, customFrom, customTo, projectId, filterKey]);

  const value = useMemo<Dashboard>(() => {
    const href = (path: string, patch: Patch = {}) => {
      const next = apply(new URLSearchParams(search), patch).toString();
      return next ? `${path}?${next}` : path;
    };
    return {
      projects,
      project,
      projectId,
      preset,
      custom: { from: customFrom, to: customTo },
      compare,
      query,
      timezone,
      currency: project?.currency ?? "USD",
      rangeLabel: `${PRESET_LABELS[preset]} · ${formatRange(query, timezone)}`,
      compareLabel:
        compare === "off"
          ? "vs previous period"
          : `vs ${formatRange(comparisonRange(query, compare, timezone), timezone)}`,
      key: `${projectId}|${preset}|${customFrom}|${customTo}|${compare}|${filterKey}`,
      version: version * 1e9 + query.to,
      invalidate,
      update: (patch) => router.push(href(pathname, patch), { scroll: false }),
      href,
    };
  }, [projects, project, projectId, preset, customFrom, customTo, compare, query, timezone, filterKey, version, invalidate, search, router, pathname]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
