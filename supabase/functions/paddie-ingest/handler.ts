// Validates and cleans a batch from the tracker. No Deno APIs here, so it can be unit tested.
import { EVENT_TYPES } from "../../../packages/shared/src/index.ts";

export type Batch = {
  p_key: string;
  p_origin: string;
  p_session: string;
  p_visitor: string | null;
  p_client: Record<string, string | null>;
  p_events: Record<string, unknown>[];
};
export type Record_ = (batch: Batch) => Promise<"ok" | "forbidden" | "limited">;

export const MAX_EVENTS = 50;
const MAX_BYTES = 64 * 1024;
const DAY = 86_400_000;
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python-requests/i;
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

const reply = (status: number) => new Response(null, { status, headers: CORS });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" && v !== "" ? v.slice(0, max) : null);

/** Removes email addresses, card-like numbers and phone numbers (PADDIE.md section 9). */
export const redact = (value: string) =>
  value
    .replace(/[\w.+-]+(@|%40)[\w-]+(\.[\w-]+)+/gi, "[email]")
    // International numbers first: with their spaces removed they are as long as a card number.
    .replace(/\+\d[\d ()-]{7,}\d/g, "[phone]")
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, "[card]")
    .replace(/\b\d{3}[ -]\d{3,4}[ -]\d{4}\b|\b0\d{10}\b/g, "[phone]");
const clean = (v: unknown, max: number) => {
  const s = text(v, max);
  return s === null ? null : redact(s);
};

export function parseUserAgent(ua: string) {
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge"
    : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /OPR\//.test(ua) ? "Opera"
    : /Firefox|FxiOS/.test(ua) ? "Firefox"
    : /Chrome|CriOS/.test(ua) ? "Chrome"
    : /Safari/.test(ua) ? "Safari" : "Other";
  const os = /iPad/.test(ua) ? "iPadOS"
    : /iPhone|iPod/.test(ua) ? "iOS"
    : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "macOS"
    : /CrOS/.test(ua) ? "ChromeOS"
    : /Linux/.test(ua) ? "Linux" : "Other";
  const device = /iPad|Tablet/.test(ua) || (os === "Android" && !/Mobi/.test(ua)) ? "tablet" : /Mobi|iPhone|iPod/.test(ua) ? "mobile" : "desktop";
  return { browser, os, device };
}

const canonicalZone = (zone: string) => new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;

/** Time zone to country code, from the runtime's own locale data. */
function zoneCountries() {
  type Zoned = Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };
  const map = new Map<string, string>();
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of letters) {
    for (const b of letters) {
      const tag = `und-${a}${b}`;
      // Retired codes, such as DD for East Germany, are replaced by their successor. Skip them.
      if (Intl.getCanonicalLocales(tag)[0] !== tag) continue;
      const locale = new Intl.Locale(tag) as Zoned;
      for (const zone of locale.getTimeZones?.() ?? locale.timeZones ?? []) map.set(canonicalZone(zone), a + b);
    }
  }
  return map;
}
let zones: Map<string, string> | undefined;

/**
 * Country name, from the edge network's header where there is one, otherwise from the browser's time zone.
 * The IP address is never read. The time zone is the device's setting, so a VPN does not change it.
 */
export function country(headers: Headers, timezone?: unknown): string | null {
  let code = headers.get("cf-ipcountry") ?? headers.get("x-country-code") ?? "";
  if (!code && typeof timezone === "string" && timezone.length <= 60) {
    try {
      code = (zones ??= zoneCountries()).get(canonicalZone(timezone)) ?? "";
    } catch {
      // Not a time zone the runtime knows.
    }
  }
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") return null;
  return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? null;
}

function properties(v: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!isObject(v)) return out;
  for (const [key, value] of Object.entries(v).slice(0, 20)) {
    if (typeof value === "string") out[key.slice(0, 40)] = redact(value.slice(0, 300));
    else if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) out[key.slice(0, 40)] = value;
  }
  return out;
}

function referrer(v: unknown, origin: string): { referrer: string | null; referrer_host: string | null } {
  try {
    const url = new URL(String(v));
    if (url.protocol.startsWith("http") && url.origin !== origin) {
      return { referrer: redact(`${url.origin}${url.pathname}`.slice(0, 2048)), referrer_host: url.hostname.replace(/^www\./, "") };
    }
  } catch {
    // Not a URL: treat as no referrer.
  }
  return { referrer: null, referrer_host: null };
}

/** Returns null when any event is unusable, so that a bad batch is rejected whole. */
function event(v: unknown, origin: string, now: number): Record<string, unknown> | null {
  if (!isObject(v) || !(EVENT_TYPES as readonly unknown[]).includes(v.type)) return null;
  const at = v.at;
  if (typeof at !== "number" || !Number.isFinite(at) || Math.abs(now - at) > DAY) return null;
  const utm = isObject(v.utm) ? v.utm : {};
  return {
    type: v.type,
    at: new Date(at).toISOString(),
    name: clean(v.name, 200),
    path: clean(v.path, 2048),
    title: clean(v.title, 300),
    ...referrer(v.referrer, origin),
    utm_source: clean(utm.source, 100),
    utm_medium: clean(utm.medium, 100),
    utm_campaign: clean(utm.campaign, 100),
    utm_term: clean(utm.term, 100),
    utm_content: clean(utm.content, 100),
    delta: typeof v.delta === "number" ? Math.round(Math.min(90_000, Math.max(0, v.delta))) : 0,
    properties: properties(v.props),
  };
}

export const createHandler = (record: Record_, now: () => number = Date.now) =>
  async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return reply(204);
    if (request.method !== "POST") return reply(405);

    const origin = request.headers.get("origin");
    if (!origin) return reply(403);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return reply(413);

    const raw = await request.text();
    if (raw.length > MAX_BYTES) return reply(413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400);
    }
    if (!isObject(body) || !Array.isArray(body.events) || body.events.length < 1 || body.events.length > MAX_EVENTS) return reply(400);
    const key = text(body.key, 100);
    const session = typeof body.session === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.session) ? body.session : null;
    if (!key || !session) return reply(400);

    const events = body.events.map((e) => event(e, origin, now()));
    if (events.some((e) => e === null)) return reply(400);

    const ua = request.headers.get("user-agent") ?? "";
    // Accepted and dropped, so a crawler learns nothing.
    if (BOT.test(ua)) return reply(204);

    const result = await record({
      p_key: key,
      p_origin: origin,
      p_session: session,
      p_visitor: text(body.visitor, 64),
      p_client: { ...parseUserAgent(ua), country: country(request.headers, body.timezone), screen: text(body.screen, 20), language: text(body.language, 35) },
      p_events: events as Record<string, unknown>[],
    });
    return reply(result === "ok" ? 204 : result === "limited" ? 429 : 403);
  };
