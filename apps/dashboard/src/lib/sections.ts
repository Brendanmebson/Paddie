import {
  Activity,
  Bell,
  Bug,
  CircleGauge,
  FileText,
  Flag,
  Gauge,
  LayoutDashboard,
  LayoutGrid,
  MonitorSmartphone,
  MousePointerClick,
  Settings,
  ShieldCheck,
  Target,
  Users,
  Waypoints,
  type LucideIcon,
} from "lucide-react";

export type Section = { slug: string; label: string; icon: LucideIcon; anchors?: [id: string, label: string][]; filters?: boolean };

export const GROUPS: { label: string; sections: Section[] }[] = [
  {
    label: "Monitor",
    sections: [
      { slug: "overview", label: "Overview", icon: LayoutDashboard, filters: true },
      { slug: "realtime", label: "Realtime", icon: Activity },
    ],
  },
  {
    label: "Analyze",
    sections: [
      {
        slug: "traffic",
        label: "Traffic",
        icon: Waypoints,
        filters: true,
        anchors: [["channels", "Sources and channels"], ["referrers", "Referrers and search"], ["campaigns", "Campaigns"], ["landing", "Landing pages"], ["geography", "Geography"]],
      },
      {
        slug: "behavior",
        label: "Behavior",
        icon: MousePointerClick,
        filters: true,
        anchors: [["pages", "Pages"], ["paths", "Path exploration"], ["site-search", "Site search"], ["events", "Events"], ["clicks", "Clicks and heatmap"], ["scroll", "Scroll depth"], ["links", "Outbound and downloads"]],
      },
      {
        slug: "conversions",
        label: "Conversions",
        icon: Target,
        filters: true,
        anchors: [["goals", "Goals"], ["funnels", "Funnels"], ["forms", "Form submissions"]],
      },
      {
        slug: "audience",
        label: "Audience",
        icon: Users,
        filters: true,
        anchors: [["visitors", "Visitors"], ["engagement", "Engagement"], ["retention", "Retention"], ["journeys", "Visitor timeline"]],
      },
      {
        slug: "technology",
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
      { slug: "performance", label: "Performance", icon: Gauge, filters: true, anchors: [["vitals", "Core Web Vitals"], ["slow", "Slowest pages"]] },
      { slug: "errors", label: "Errors", icon: Bug, filters: true, anchors: [["js", "JavaScript errors"], ["failed-forms", "Failed forms"]] },
    ],
  },
  {
    label: "Workspace",
    sections: [
      { slug: "reports", label: "Reports", icon: FileText, filters: true, anchors: [["builder", "Report builder"], ["saved", "Saved reports"]] },
      { slug: "dashboards", label: "Dashboards", icon: LayoutGrid, filters: true },
      { slug: "alerts", label: "Alerts", icon: Bell },
      { slug: "annotations", label: "Annotations", icon: Flag },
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

export const BRAND_ICON = CircleGauge;
