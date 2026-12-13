import type { DeviceType } from "@paddie/shared";
import { DAY, parseDayKey, zonedParts } from "../../lib/dates.ts";
import type { Channel, Pageview, Session, SessionEvent } from "../types.ts";
import type { PageDef, Profile } from "./catalog.ts";

export const HISTORY_DAYS = 396;

/** Small, fast, seedable generator so every run produces the same history. */
export function random(seed: string): () => number {
  let h = 1779033703;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353) | 0;
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;

const between = (r: Rand, min: number, max: number) => min + r() * (max - min);
const int = (r: Rand, min: number, max: number) => Math.floor(between(r, min, max + 1));
const pick = <T>(r: Rand, list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;

function weighted<T>(r: Rand, list: readonly (readonly [T, number])[]): T {
  let target = r() * list.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, weight] of list) {
    target -= weight;
    if (target <= 0) return value;
  }
  return (list[list.length - 1] as readonly [T, number])[0];
}

const HOURS: [number, number][] = [2, 1, 1, 1, 1, 2, 3, 5, 8, 10, 10, 9, 9, 10, 9, 8, 8, 8, 9, 10, 10, 8, 5, 3].map(
  (weight, hour) => [hour, weight],
);

const PLACES: Record<string, { regions: [string, string][]; language: string }> = {
  Nigeria: { regions: [["Lagos", "Lagos"], ["Lagos", "Ikeja"], ["FCT", "Abuja"], ["Rivers", "Port Harcourt"], ["Oyo", "Ibadan"]], language: "en-NG" },
  Ghana: { regions: [["Greater Accra", "Accra"], ["Ashanti", "Kumasi"]], language: "en-GH" },
  Kenya: { regions: [["Nairobi", "Nairobi"], ["Mombasa", "Mombasa"]], language: "en-KE" },
  "South Africa": { regions: [["Gauteng", "Johannesburg"], ["Western Cape", "Cape Town"]], language: "en-ZA" },
  "United Kingdom": { regions: [["England", "London"], ["England", "Manchester"], ["Scotland", "Glasgow"]], language: "en-GB" },
  "United States": { regions: [["California", "San Francisco"], ["New York", "New York"], ["Texas", "Austin"]], language: "en-US" },
  Canada: { regions: [["Ontario", "Toronto"], ["British Columbia", "Vancouver"]], language: "en-CA" },
  Germany: { regions: [["Berlin", "Berlin"], ["Bavaria", "Munich"]], language: "de-DE" },
  Netherlands: { regions: [["North Holland", "Amsterdam"]], language: "nl-NL" },
  India: { regions: [["Karnataka", "Bengaluru"], ["Maharashtra", "Pune"], ["Delhi", "Delhi"]], language: "en-IN" },
  Brazil: { regions: [["Sao Paulo", "Sao Paulo"]], language: "pt-BR" },
};

type Tech = { device: DeviceType; browser: string; os: string; screens: string[] };
const TECH: [Tech, number][] = [
  [{ device: "mobile", browser: "Chrome", os: "Android", screens: ["360x800", "412x915"] }, 34],
  [{ device: "mobile", browser: "Safari", os: "iOS", screens: ["390x844", "430x932"] }, 17],
  [{ device: "mobile", browser: "Samsung Internet", os: "Android", screens: ["384x854"] }, 4],
  [{ device: "desktop", browser: "Chrome", os: "Windows", screens: ["1920x1080", "1366x768"] }, 20],
  [{ device: "desktop", browser: "Chrome", os: "macOS", screens: ["1440x900", "1728x1117"] }, 8],
  [{ device: "desktop", browser: "Safari", os: "macOS", screens: ["1440x900"] }, 6],
  [{ device: "desktop", browser: "Edge", os: "Windows", screens: ["1920x1080"] }, 5],
  [{ device: "desktop", browser: "Firefox", os: "Linux", screens: ["1920x1080"] }, 3],
  [{ device: "tablet", browser: "Safari", os: "iPadOS", screens: ["820x1180"] }, 3],
];

export function dayNumber(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day) / DAY;
}

const keyOfDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/** Expected sessions for a day, before noise. */
function volume(profile: Profile, day: number, today: number): number {
  const age = today - day;
  const weekday = new Date(day * DAY).getUTCDay();
  const weekend = weekday === 0 || weekday === 6 ? profile.weekend : 1;
  const trend = 1 + profile.growth * (1 - age / HISTORY_DAYS) - profile.growth / 2;
  const launch = profile.campaigns.reduce((boost, c) => {
    const since = c.daysAgo - age;
    return since >= 0 && since < 6 ? boost + 0.45 * (1 - since / 6) : boost;
  }, 1);
  return profile.dailySessions * weekend * trend * launch;
}

function vitals(r: Rand, path: string, device: DeviceType): Pageview["vitals"] {
  const slow = path.startsWith("/checkout") || path === "/book" || path === "/docs/api-reference" ? 1.55 : 1;
  const hardware = device === "desktop" ? 0.8 : 1.15;
  const skew = () => Math.exp(between(r, -0.55, 0.55) + (r() < 0.07 ? between(r, 0.5, 1.3) : 0));
  const k = slow * hardware;
  return {
    LCP: Math.round(1900 * k * skew()),
    INP: Math.round(130 * k * skew()),
    CLS: Number((0.055 * k * skew() * skew()).toFixed(3)),
    FCP: Math.round(1200 * k * skew()),
    TTFB: Math.round(420 * slow * skew()),
  };
}

/** Where an element sits on the 1000 by 1600 page sketch used by the click heatmap. */
export function elementPosition(path: string, element: string): { x: number; y: number } {
  const r = random(`${path}:${element}`);
  const nav = element.startsWith("nav-");
  return { x: Math.round(between(r, 140, 860)), y: Math.round(nav ? between(r, 40, 90) : between(r, 220, 1420)) };
}

export function generateDay(profile: Profile, day: number, today: number): Session[] {
  const projectId = profile.project.id;
  const r = random(`${projectId}:${keyOfDay(day)}`);
  const dayStart = parseDayKey(keyOfDay(day), profile.project.timezone) as number;
  const count = Math.max(0, Math.round(volume(profile, day, today) * between(r, 0.82, 1.18)));
  const firstDay = today - HISTORY_DAYS + 1;
  const sessions: Session[] = [];
  let newCount = 0;

  for (let i = 0; i < count; i++) {
    const start = dayStart + weighted(r, HOURS) * 3_600_000 + Math.floor(r() * 3_600_000);

    // Returning visitors point back at someone first seen on an earlier day; short gaps are likelier.
    let visitorId = "";
    let isNew = true;
    if (r() < 0.27) {
      const gap = r() < 0.12 ? 0 : Math.ceil(Math.pow(r(), 2.6) * 60);
      const firstSeen = day - gap;
      if (firstSeen >= firstDay) {
        const pool = gap === 0 ? newCount : Math.floor(volume(profile, firstSeen, today) * 0.6);
        if (pool > 0) {
          visitorId = `v_${projectId}_${firstSeen}_${int(r, 0, pool - 1)}`;
          isNew = false;
        }
      }
    }
    if (isNew) visitorId = `v_${projectId}_${day}_${newCount++}`;

    const tech = weighted(r, TECH);
    const country = weighted(r, profile.countries);
    const place = PLACES[country] ?? { regions: [["Unknown", "Unknown"] as [string, string]], language: "en" };
    const [region, city] = pick(r, place.regions);

    let channel = weighted(r, profile.channels);
    const age = today - day;
    const running = profile.campaigns.filter((c) => age <= c.daysAgo && age > c.daysAgo - 30);
    const campaign = running.length && r() < 0.16 ? pick(r, running) : null;
    if (campaign) channel = campaign.channel;

    let referrer = "";
    let searchQuery = "";
    let utm: Session["utm"] = null;
    if (channel === "Organic search") {
      referrer = weighted(r, [["google.com", 86], ["bing.com", 8], ["duckduckgo.com", 6]]);
      if (r() < 0.3) searchQuery = pick(r, profile.searchTerms);
    } else if (channel === "Referral") referrer = pick(r, profile.referrers);
    else if (channel === "Social") referrer = pick(r, ["instagram.com", "x.com", "linkedin.com", "facebook.com"]);
    if (campaign) {
      utm = { source: campaign.source, medium: campaign.medium, campaign: campaign.campaign, term: "", content: pick(r, ["banner", "text-link"]) };
    } else if (channel === "Paid") {
      referrer = "google.com";
      utm = { source: "google", medium: "cpc", campaign: "always-on", term: pick(r, profile.searchTerms), content: "text-ad" };
    } else if (channel === "Email") {
      utm = { source: "newsletter", medium: "email", campaign: "product-updates", term: "", content: "header" };
    }

    const session: Session = {
      id: `s_${projectId}_${day}_${i}`,
      projectId,
      visitorId,
      isNew,
      start,
      duration: 0,
      country,
      region,
      city,
      device: tech.device,
      browser: tech.browser,
      os: tech.os,
      screen: pick(r, tech.screens),
      language: place.language,
      referrer,
      channel: channel as Channel,
      utm,
      searchQuery,
      pages: [],
      events: [],
    };

    let clock = start;
    const bounce = r() < (tech.device === "mobile" ? 0.3 : 0.22);
    const visit = (def: PageDef) => {
      const seconds = bounce ? int(r, 1, 9) : Math.round(Math.exp(between(r, 2.2, 5.2)));
      const depth = r();
      const scroll = depth < 0.12 ? 0 : depth < 0.34 ? 25 : depth < 0.56 ? 50 : depth < 0.76 ? 75 : 100;
      session.pages.push({ path: def.path, at: clock, seconds, scroll, vitals: vitals(r, def.path, tech.device) });
      const at = clock + Math.floor(seconds * 500);
      const event = (e: Omit<SessionEvent, "path" | "at">) => session.events.push({ ...e, path: def.path, at });
      if (!bounce) {
        const clicks = r() < 0.55 ? (r() < 0.25 ? 2 : 1) : 0;
        for (let c = 0; c < clicks; c++) {
          const element = pick(r, def.elements);
          const spot = elementPosition(def.path, element);
          event({
            kind: "click",
            name: element,
            x: Math.round(spot.x + between(r, -120, 120) * r()),
            y: Math.round(spot.y + between(r, -55, 55) * r()),
          });
        }
        if (r() < 0.03) event({ kind: "outbound", name: "outbound_click", detail: pick(r, profile.outbound) });
        if (r() < 0.018) event({ kind: "download", name: "file_download", detail: pick(r, profile.downloads) });
        if (r() < 0.025) event({ kind: "search", name: "site_search", detail: pick(r, profile.siteSearches) });
        if (r() < 0.028) event({ kind: "form_submit", name: pick(r, profile.forms), ok: r() < 0.9 });
      }
      if (r() < 0.006) {
        const error = pick(r, profile.errors);
        event({ kind: "error", name: error.message, detail: error.source });
      }
      clock += seconds * 1000;
    };

    const entry = weighted(r, profile.pages.map((p) => [p, p.weight] as const));
    visit(entry);
    if (!bounce) {
      let extra = r() < 0.4 ? 0 : int(r, 1, 3);
      while (extra-- > 0) visit(weighted(r, profile.pages.map((p) => [p, p.weight] as const)));
      if (r() < profile.intent) {
        const plan = profile.plans.length ? pick(r, profile.plans) : undefined;
        for (const step of profile.journey) {
          if (r() > step.keep) break;
          if ("page" in step) {
            const def = profile.pages.find((p) => p.path === step.page);
            if (def) visit(def);
          } else {
            const value = step.value && Math.round(between(r, ...step.value) / 10) * 10;
            session.events.push({ kind: step.kind ?? "custom", name: step.event, path: session.pages.at(-1)?.path ?? "/", at: clock, value, detail: plan });
          }
        }
      }
    }
    session.duration = session.pages.reduce((sum, p) => sum + p.seconds, 0);
    sessions.push(session);
  }
  return sessions.sort((a, b) => a.start - b.start);
}
