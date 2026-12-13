"use client";

import { useEffect, type ComponentType } from "react";
import { dataSource } from "@/data";
import { seriesStyle } from "@/lib/colors";
import { findSection } from "@/lib/sections";
import { useDashboard } from "@/lib/state";
import { useData } from "@/lib/use-data";
import { ProjectIcon } from "../data/project-icon";
import { NoEvents } from "../data/install-snippet";
import { FilterBar } from "../shell/filter-bar";
import { Skeleton } from "../ui/panel";
import { Admin } from "./admin";
import { Alerts } from "./alerts";
import { Annotations } from "./annotations";
import { Audience } from "./audience";
import { Behavior } from "./behavior";
import { Conversions } from "./conversions";
import { Dashboards } from "./dashboards";
import { Errors } from "./errors";
import { LiveVisitors, Overview } from "./overview";
import { Performance } from "./performance";
import { Realtime } from "./realtime";
import { Reports } from "./reports";
import { Settings } from "./settings";
import { Technology } from "./technology";
import { Traffic } from "./traffic";

const VIEWS: Record<string, ComponentType> = {
  overview: Overview,
  realtime: Realtime,
  traffic: Traffic,
  behavior: Behavior,
  conversions: Conversions,
  audience: Audience,
  technology: Technology,
  performance: Performance,
  errors: Errors,
  reports: Reports,
  dashboards: Dashboards,
  alerts: Alerts,
  annotations: Annotations,
  settings: Settings,
  admin: Admin,
};

/** Sections that have something to show before the first event arrives. */
const WORKS_WITHOUT_EVENTS = new Set(["settings", "admin", "alerts", "annotations"]);

export function SectionView({ slug }: { slug: string }) {
  const { project, projectId, version } = useDashboard();
  const section = findSection(slug)!;
  const View = VIEWS[slug]!;
  const installed = useData(
    projectId ? `installed|${projectId}` : null,
    () => (projectId === "all" ? Promise.resolve({ received: true }) : dataSource.verifyInstallation(projectId)),
    version,
  );

  // Anchor targets render after their data, so the browser's own jump to the hash finds nothing.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id || !installed) return;
    const timer = setTimeout(() => document.getElementById(id)?.scrollIntoView(), 400);
    return () => clearTimeout(timer);
  }, [installed, slug]);

  const waiting = installed && !installed.received && !WORKS_WITHOUT_EVENTS.has(slug);

  return (
    <div className="contents" style={seriesStyle(section.hue)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">
          {section.label}
          {project && slug !== "admin" && (
            <span className="ml-3 inline-flex items-center gap-1.5 align-middle text-sm font-normal text-text-3">
              <ProjectIcon project={project} />
              {project.domain}
            </span>
          )}
        </h1>
        {slug === "overview" && installed?.received && <LiveVisitors />}
      </div>
      {section.filters && installed?.received && <FilterBar />}
      {!installed ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label={`Loading ${section.label}`}>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : waiting ? (
        <NoEvents />
      ) : (
        <View />
      )}
    </div>
  );
}
