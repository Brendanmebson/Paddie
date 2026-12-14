import type { Hue } from "./colors";
import {
  Activity,
  Bell,
  Bug,
  FileText,
  Flag,
  Gauge,
  HeartPulse,
  LayoutDashboard,
  LayoutGrid,
  MonitorSmartphone,
  MousePointerClick,
  Settings,
  ShieldCheck,
  Target,
  UserPlus,
  Video,
  Users,
  Waypoints,
  type LucideIcon,
} from "lucide-react";

export type Section = { slug: string; label: string; icon: LucideIcon; hue?: Hue; anchors?: [id: string, label: string][]; filters?: boolean };

export const GROUPS: { label: string; sections: Section[] }[] = [
  {
    label: "Monitor",
    sections: [
      { slug: "overview", hue: 1, label: "Overview", icon: LayoutDashboard, filters: true },
      { slug: "realtime", hue: 3, label: "Realtime", icon: Activity },
    ],
  },
  {
    label: "Analyze",
    sections: [
      {
        slug: "traffic",
        hue: 4,
        label: "Traffic",
        icon: Waypoints,
        filters: true,
        anchors: [["channels", "Sources and channels"], ["referrers", "Referrers and search"], ["campaigns", "Campaigns"], ["ads", "Ad spend"], ["landing", "Landing pages"], ["geography", "Geography"]],
      },
      {
        slug: "behavior",
        hue: 2,
        label: "Behavior",
        icon: MousePointerClick,
        filters: true,
        anchors: [["pages", "Pages"], ["paths", "Path exploration"], ["site-search", "Site search"], ["events", "Events"], ["clicks", "Clicks and heatmap"], ["scroll", "Scroll depth"], ["links", "Outbound and downloads"]],
      },
      {
        slug: "conversions",
        hue: 6,
        label: "Conversions",
        icon: Target,
        filters: true,
        anchors: [["goals", "Goals"], ["funnels", "Funnels"], ["forms", "Form submissions"]],
      },
      {
        slug: "audience",
        hue: 5,
        label: "Audience",
        icon: Users,
        filters: true,
        anchors: [["visitors", "Visitors"], ["engagement", "Engagement"], ["retention", "Retention"], ["journeys", "Visitor timeline"]],
      },
      { slug: "replays", hue: 5, label: "Replays", icon: Video },
      {
        slug: "technology",
        hue: 1,
        label: "Technology",
        icon: MonitorSmartphone,
        filters: true,
        anchors: [["devices", "Devices"], ["browsers", "Browsers and systems"], ["screens", "Screens and language"]],
      },
    ],
  },
  {
    label: "Health",
    sections: [
      { slug: "performance", hue: 3, label: "Performance", icon: Gauge, filters: true, anchors: [["vitals", "Core Web Vitals"], ["slow", "Slowest pages"]] },
      { slug: "errors", hue: 5, label: "Errors", icon: Bug, filters: true, anchors: [["js", "JavaScript errors"], ["failed-forms", "Failed forms"]] },
      { slug: "monitoring", hue: 6, label: "Monitoring", icon: HeartPulse, anchors: [["uptime", "Uptime"], ["deployments", "Deployments"], ["services", "Services"], ["connections", "Connections"]] },
    ],
  },
  {
    label: "Workspace",
    sections: [
      { slug: "reports", hue: 4, label: "Reports", icon: FileText, filters: true, anchors: [["builder", "Report builder"], ["saved", "Saved reports"]] },
      { slug: "dashboards", hue: 1, label: "Dashboards", icon: LayoutGrid, filters: true },
      { slug: "alerts", hue: 2, label: "Alerts", icon: Bell },
      { slug: "annotations", hue: 6, label: "Annotations", icon: Flag },
      { slug: "team", hue: 1, label: "Team and sharing", icon: UserPlus, anchors: [["members", "Members"], ["public", "Public page"]] },
    ],
  },
  {
    label: "Manage",
    sections: [
      {
        slug: "settings",
        label: "Settings",
        icon: Settings,
        anchors: [["project", "Project"], ["install", "Install snippet"], ["keys", "Write keys"], ["privacy", "Privacy and retention"], ["members", "Members"], ["data", "Data export and deletion"]],
      },
      { slug: "admin", label: "Admin", icon: ShieldCheck },
    ],
  },
];

export const SECTIONS = GROUPS.flatMap((g) => g.sections);

export const findSection = (slug: string) => SECTIONS.find((s) => s.slug === slug);
