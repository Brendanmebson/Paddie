"use client";

import { useEffect, type ComponentType } from "react";
import { dataSource } from "@/data";
import { seriesStyle } from "@/lib/colors";
import { findSection } from "@/lib/sections";
import { useDashboard } from "@/lib/state";
import { LIVE } from "@/lib/supabase/env";
import { useData } from "@/lib/use-data";
import { ProjectIcon } from "../data/project-icon";
import { InstallSnippet, NoEvents } from "../data/install-snippet";
import { FilterBar } from "../shell/filter-bar";
import { EmptyState, Panel, Skeleton } from "../ui/panel";
import { Admin } from "./admin";
import { Alerts } from "./alerts";
import { Annotations } from "./annotations";
import { Audience } from "./audience";
import { Behavior } from "./behavior";
import { Conversions } from "./conversions";
import { Dashboards } from "./dashboards";
import { Errors } from "./errors";
import { Monitoring } from "./monitoring";
import { LiveVisitors, Overview } from "./overview";
import { Performance } from "./performance";
import { Realtime } from "./realtime";
import { Replays } from "./replays";
import { Reports } from "./reports";
import { Settings } from "./settings";
import { Team } from "./team";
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
  monitoring: Monitoring,
  reports: Reports,
  dashboards: Dashboards,
  alerts: Alerts,
  annotations: Annotations,
  replays: Replays,
  team: Team,
  settings: Settings,
  admin: Admin,
};

/** Sections that have something to show before the first event arrives. */
const WORKS_WITHOUT_EVENTS = new Set(["settings", "admin", "alerts", "annotations", "monitoring", "replays", "team"]);

/** Sections that read real data so far. The rest say when they arrive rather than show made-up figures. */
const READY = new Set(["overview", "realtime", "traffic", "behavior", "conversions", "annotations", "audience", "technology", "performance", "errors", "reports", "dashboards", "alerts", "monitoring", "replays", "team"]);

export function SectionView({ slug }: { slug: string }) {
  const { project, projects, projectId, version, invalidate } = useDashboard();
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

  const later = LIVE && !READY.has(slug);
  const waiting = installed && !installed.received && !later && !WORKS_WITHOUT_EVENTS.has(slug);

  // Look again while the first event is still on its way.
  useEffect(() => {
    if (!LIVE || !waiting) return;
    const timer = setInterval(invalidate, 5_000);
    return () => clearInterval(timer);
  }, [waiting, invalidate]);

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
      {section.filters && !later && installed?.received && <FilterBar />}
      {projects?.length === 0 ? (
        <Panel title="No projects yet">
          <EmptyState icon={section.icon} title="Add your first project">
            Use the + button at the top to add a website, then paste its snippet into the site.
          </EmptyState>
        </Panel>
      ) : later ? (
        <Panel title={section.label}>
          <EmptyState icon={section.icon} title="Arrives in a later phase">
            This section does not read your data yet.
          </EmptyState>
          {slug === "settings" && project && <InstallSnippet projectId={project.id} />}
        </Panel>
      ) : !installed ? (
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
