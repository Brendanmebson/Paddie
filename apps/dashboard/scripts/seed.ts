// Writes the demo projects and their recent traffic to supabase/seed.sql, which `supabase db reset` loads.
// Usage: pnpm seed [days]. For local and test databases only.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PROFILES } from "../src/data/seed/catalog.ts";
import { defaultItems } from "../src/data/seed/defaults.ts";
import { dayNumber, generateDay, HISTORY_DAYS } from "../src/data/seed/generate.ts";
import { DAY } from "../src/lib/dates.ts";

// One .env for the whole repo, at its root. Absent in CI, where nothing in it is required.
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const days = Math.min(HISTORY_DAYS, Math.max(1, Number(process.argv[2]) || 14));
const ownerEmail = process.env.SEED_OWNER_EMAIL || "dev@example.com";
const now = Date.now();

/** The same demo id always maps to the same uuid. */
function uuid(name: string): string {
  const h = createHash("sha256").update(`paddie:${name}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

type Value = string | number | boolean | null | undefined;
const literal = (v: Value): string => {
  if (v === null || v === undefined || v === "") return "null";
  if (typeof v === "string") return `'${v.replaceAll("'", "''")}'`;
  return String(v);
};
const json = (v: unknown) => JSON.stringify(v);
const time = (ms: number) => new Date(ms).toISOString();

const sql: string[] = [];
function insert(table: string, columns: string[], rows: Value[][]) {
  for (let i = 0; i < rows.length; i += 500) {
    const values = rows.slice(i, i + 500).map((row) => `(${row.map(literal).join(",")})`);
    sql.push(`insert into ${table} (${columns.join(",")}) values\n${values.join(",\n")};`);
  }
}

const owner = uuid(`owner:${ownerEmail}`);
sql.push(
  `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change) values
('00000000-0000-0000-0000-000000000000', '${owner}', 'authenticated', 'authenticated', ${literal(ownerEmail)}, '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');`,
  `insert into auth.identities (user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at) values
('${owner}', '${owner}', 'email', ${literal(json({ sub: owner, email: ownerEmail }))}, now(), now(), now());`,
);

const items = defaultItems(PROFILES, now);
insert("paddie.creators", ["user_id"], [[owner]]);
insert(
  "paddie.projects",
  ["id", "owner_id", "name", "slug", "primary_domain", "allowed_origins", "timezone", "currency", "plan", "retention_days", "created_at"],
  PROFILES.map(({ project: p }) => [
    uuid(p.id), owner, p.name, p.id, p.domain, `{${p.allowedOrigins.join(",")}}`, p.timezone, p.currency, p.plan, p.retentionDays,
    time(now - HISTORY_DAYS * DAY),
  ]),
);
insert("paddie.project_keys", ["id", "project_id", "write_key", "created_at"],
  items.keys.map((k) => [uuid(k.id), uuid(k.projectId), k.key, time(k.createdAt)]));
insert("paddie.goals", ["id", "project_id", "name", "kind", "match", "value"],
  items.goals.map((g) => [uuid(g.id), uuid(g.projectId), g.name, g.kind, g.match, g.value]));
insert("paddie.funnels", ["id", "project_id", "name", "steps"],
  items.funnels.map((f) => [uuid(f.id), uuid(f.projectId), f.name, json(f.steps)]));
insert("paddie.reports", ["id", "project_id", "name", "kind", "config", "created_by", "created_at"],
  items.reports.map((r) => [uuid(r.id), uuid(r.projectId), r.name, r.config.chart, json(r.config), owner, time(r.createdAt)]));
insert("paddie.dashboards", ["id", "project_id", "name", "layout", "is_default"],
  items.dashboards.map((d) => [uuid(d.id), uuid(d.projectId), d.name, json(d.layout), d.isDefault]));
insert("paddie.alerts", ["id", "project_id", "metric", "comparator", "threshold", "channel", "target", "enabled"],
  items.alerts.map((a) => [uuid(a.id), uuid(a.projectId), a.metric, a.comparator, a.threshold, a.channel, a.target, a.enabled]));
insert("paddie.annotations", ["id", "project_id", "date", "text", "tag"],
  items.annotations.map((a) => [uuid(a.id), uuid(a.projectId), a.date, a.text, a.tag]));

for (const profile of PROFILES) {
  const projectId = uuid(profile.project.id);
  const today = dayNumber(now, profile.project.timezone);
  const sessions: Value[][] = [];
  const events: Value[][] = [];

  for (let day = today - days + 1; day <= today; day++) {
    for (const s of generateDay(profile, day, today)) {
      if (s.start > now) continue;
      const id = uuid(s.id);
      const add = (type: string, at: number, name: Value, path: string, properties: object = {}, value?: number) => {
        if (at <= now) events.push([projectId, id, type, name, path, json(properties), value ?? null, time(at)]);
      };

      for (const page of s.pages) {
        add("pageview", page.at, null, page.path);
        const left = page.at + page.seconds * 1000;
        if (page.scroll) add("scroll", left, null, page.path, {}, page.scroll);
        for (const [name, value] of Object.entries(page.vitals)) add("vital", left, name, page.path, {}, value);
      }
      for (const e of s.events) {
        if (e.kind === "click") add("click", e.at, e.name, e.path, { x: e.x, y: e.y });
        else if (e.kind === "outbound" || e.kind === "download") add(e.kind, e.at, e.name, e.path, { url: e.detail });
        else if (e.kind === "form_submit") add("form_submit", e.at, e.name, e.path, { ok: e.ok });
        else if (e.kind === "error") add("error", e.at, e.name, e.path, { source: e.detail });
        else if (e.kind === "search") add("custom", e.at, e.name, e.path, { query: e.detail });
        else add("custom", e.at, e.name, e.path, e.detail ? { plan: e.detail } : {}, e.value);
      }

      sessions.push([
        id, projectId, s.id, s.visitorId, time(s.start), time(Math.min(now, s.start + s.duration * 1000)), s.duration * 1000,
        s.pages[0]?.path, s.pages.at(-1)?.path, s.country, s.region, s.city, s.device, s.browser, s.os, s.screen, s.language,
        s.referrer, s.utm?.source, s.utm?.medium, s.utm?.campaign, s.utm?.term, s.utm?.content, s.pages.length === 1,
      ]);
    }
  }

  insert("paddie.sessions", [
    "id", "project_id", "session_key", "visitor_id", "started_at", "last_seen_at", "duration_ms", "entry_path", "exit_path",
    "country", "region", "city", "device_type", "browser", "os", "screen", "language", "referrer_host", "utm_source",
    "utm_medium", "utm_campaign", "utm_term", "utm_content", "is_bounce",
  ], sessions);
  insert("paddie.events", ["project_id", "session_id", "type", "name", "path", "properties", "value", "created_at"], events);
  console.log(`${profile.project.name}: ${sessions.length} sessions, ${events.length} events over ${days} days`);
}

writeFileSync(new URL("../../../supabase/seed.sql", import.meta.url), `${sql.join("\n\n")}\n`);
console.log(`Wrote supabase/seed.sql. Demo owner: ${ownerEmail}`);
