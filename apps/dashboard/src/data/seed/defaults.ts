// Starting goals, funnels, reports and other saved items for the demo projects.
import { DAY, dayKey } from "../../lib/dates.ts";
import type { CollectionName, Collections } from "../types";
import type { Profile } from "./catalog";
import { random } from "./generate.ts";

export function writeKey(seed: string): string {
  const r = random(seed);
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return `pk_live_${Array.from({ length: 24 }, () => alphabet[Math.floor(r() * alphabet.length)]).join("")}`;
}

type Items = { [C in CollectionName]: Collections[C][] };

export function defaultItems(profiles: readonly Profile[], now: number): Items {
  const items: Items = {
    goals: [], funnels: [], monitors: [], connections: [], annotations: [], alerts: [], reports: [], dashboards: [], segments: [], members: [], keys: [], privacy: [],
  };
  for (const profile of profiles) {
    const { id: projectId, timezone, domain } = profile.project;
    const date = (daysAgo: number) => dayKey(now - daysAgo * DAY, timezone);
    const conversion = profile.journey.find((s) => "event" in s && s.value) ?? profile.journey.find((s) => "event" in s);
    const conversionName = conversion && "event" in conversion ? conversion.event : "signup";
    const lastPage = [...profile.journey].reverse().find((s) => "page" in s);

    items.goals.push({ id: `${projectId}-g1`, projectId, name: titleCase(conversionName), kind: "event", match: conversionName, value: 0 });
    if (lastPage && "page" in lastPage) {
      items.goals.push({ id: `${projectId}-g2`, projectId, name: `Reached ${lastPage.page}`, kind: "url", match: lastPage.page, value: 0 });
    }
    items.funnels.push({
      id: `${projectId}-f1`,
      projectId,
      name: `${titleCase(conversionName)} funnel`,
      steps: profile.journey.slice(0, 6).map((s) =>
        "page" in s ? { name: s.page, kind: "url" as const, match: s.page } : { name: titleCase(s.event), kind: "event" as const, match: s.event },
      ),
    });
    profile.campaigns.slice(0, 2).forEach((c, i) => {
      items.annotations.push({ id: `${projectId}-a${i}`, projectId, date: date(c.daysAgo), text: `Launched ${c.campaign}`, tag: "campaign" });
    });
    items.annotations.push({ id: `${projectId}-ad`, projectId, date: date(6), text: "Deployed new navigation", tag: "deploy" });
    items.alerts.push(
      { id: `${projectId}-al1`, projectId, metric: "sessions", comparator: "below", threshold: Math.round(profile.dailySessions * 0.9), channel: "email", target: `alerts@${domain}`, enabled: true },
      { id: `${projectId}-al2`, projectId, metric: "bounceRate", comparator: "above", threshold: 0.45, channel: "webhook", target: `https://hooks.${domain}/paddie`, enabled: true },
    );
    items.reports.push(
      { id: `${projectId}-r1`, projectId, name: "Sessions by channel", createdAt: now - 20 * DAY, config: { dimension: "channel", metrics: ["sessions", "users", "conversionRate"], chart: "bar", filters: {} } },
      { id: `${projectId}-r2`, projectId, name: "Mobile visitors by country", createdAt: now - 9 * DAY, config: { dimension: "country", metrics: ["users", "bounceRate"], chart: "table", filters: { device: "mobile" } } },
    );
    items.dashboards.push({
      id: `${projectId}-d1`,
      projectId,
      name: "Weekly review",
      isDefault: true,
      layout: [
        { id: "w1", kind: "metric", metric: "users", width: 1 },
        { id: "w2", kind: "metric", metric: "conversions", width: 1 },
        { id: "w3", kind: "trend", metric: "sessions", width: 2 },
        { id: "w4", kind: "sources", metric: "sessions", width: 1 },
        { id: "w5", kind: "pages", metric: "pageviews", width: 1 },
      ],
    });
    items.segments.push(
      { id: `${projectId}-s1`, projectId, name: "Mobile", filters: { device: "mobile" } },
      { id: `${projectId}-s2`, projectId, name: "Organic search", filters: { channel: "Organic search" } },
    );
    items.members.push(
      { id: `${projectId}-m1`, projectId, email: "owner@example.com", role: "owner" },
      { id: `${projectId}-m2`, projectId, email: `editor@${domain}`, role: "editor" },
    );
    items.keys.push({ id: `${projectId}-k1`, projectId, key: writeKey(`${projectId}:1`), createdAt: now - 300 * DAY, revokedAt: null });
    items.privacy.push({ id: `${projectId}-p`, projectId, respectDnt: true, consentMode: false, returningUsers: true });
  }
  return items;
}

function titleCase(text: string): string {
  const words = text.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
