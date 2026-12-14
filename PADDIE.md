# PADDIE: Self-Hosted Analytics Platform (Spec v1)

## 0. How to use this file

This file is the full specification for PADDIE, a personal analytics platform that tracks multiple websites and apps from one dashboard. Build it in the phases in section 14. Do not try to build everything in one pass.

**Build prompt (paste this into your coding agent, with this file in the project folder):**

> Read PADDIE.md completely before writing code. Build it phase by phase, starting with Phase 0. At the end of each phase: run the tests, confirm the acceptance criteria in section 14 for that phase, write a short CHANGELOG entry, and stop for review before starting the next phase. Ask before adding any dependency not listed in section 3. Never put the Supabase service role key in browser code. Keep the tracker script under 5 KB gzipped. Respect the privacy rules in section 9 in every feature you build.

---

## 1. Goals

- One dashboard to see every project I own: personal projects, client sites, and experiments.
- Analytics depth comparable to Google Analytics 4 and Plausible: traffic, behavior, conversions, audience, technology, performance, and errors.
- Full control of the data. Nothing sold, nothing shared, nothing hidden behind a paywall in v1.
- Privacy-respecting by default: cookieless, no IP storage, no cross-site tracking.
- Pro-ready architecture: a `plan` field on each project and a feature-flag layer, so a paid tier can be turned on later without a rewrite.

## 2. Non-goals (for v1)

- Session replay (video of user sessions). Listed as a Phase 9 stretch goal.
- Ad network integrations (Google Ads import, Meta Ads import). Phase 9 stretch.
- Native mobile SDKs. Web first. A React Native SDK is a Phase 9 stretch.
- Multi-tenant SaaS billing. Design for it, do not build payments yet.

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Dashboard | Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui | Fast, professional components |
| Charts | Apache ECharts (or Recharts for simple charts) | Strong for dense analytics charts |
| Database | Supabase (Postgres), Row Level Security | SQL power, auth, and the existing account |
| Auth (dashboard) | Supabase Auth, email and password, open sign-up. Email verification to be added later | Simple, single owner plus invited members later |
| Ingest | Supabase Edge Function (Deno) `ingest` | Validates and writes events without exposing keys |
| Tracker | Plain TypeScript compiled to one JS file, no dependencies | Tiny, fast, works on any site |
| Scheduling | Supabase `pg_cron`, with `pg_net` to call functions | Rollups, cleanup, uptime checks and service polling |
| Hosting | Vercel (dashboard), Supabase (data and functions) | Free tier for building; check commercial-use terms before client work |
| Testing | Vitest (unit), Playwright (end-to-end), pgTAP or SQL tests for RLS | Catches the bugs that matter here |

All PADDIE tables live in the `paddie` Postgres schema (helpers in `paddie_private`), so the Supabase project can be shared with other apps. Where this file names a table, it means the one in that schema.

Any dependency not listed above needs approval first.

## 4. Architecture

```
[Tracked website]                    [PADDIE Dashboard (Next.js)]
  paddie.js (tracker)                  sidebar, charts, tables
       |                                    |
       | sendBeacon / fetch (write key)     | reads via Supabase (auth + RLS)
       v                                    v
[Edge Function: ingest] --------> [Postgres: events, sessions, rollups]
                                            ^
                                            | pg_cron rollups (hourly, daily)
```

- The tracker only holds a **public write key** per project. It can insert events for that project and nothing else.
- The dashboard reads with the signed-in user's session. RLS limits each user to projects they own or are a member of.
- Heavy queries read from **rollup tables** (hourly and daily aggregates), not raw events, so dashboards stay fast as data grows.

### 4.1 Connections and monitoring

```
[GitHub, Vercel, Netlify] --signed webhook--> [Edge Function: hooks] ----> [Postgres: deployments, annotations]
[Websites and APIs]       <----- ping ------- [Edge Function: monitor] --> [Postgres: uptime_checks]
[Supabase, Railway, Render APIs] <-- read --- [Edge Function: monitor] --> [Postgres: service_metrics]
```

`pg_cron` triggers `monitor`. One run handles every check that is due.

## 5. Data model

### 5.1 Core tables

- `projects`: id, name, slug, primary_domain, allowed_origins (text[]), timezone, currency, plan (`free` | `pro` later), retention_days (default 395), created_at, owner_id.
- `project_keys`: id, project_id, write_key (public, unique), created_at, revoked_at.
- `project_members`: project_id, user_id, role (`owner` | `editor` | `viewer`).
- `sessions`: id (uuid), project_id, session_key (anonymous random id), started_at, last_seen_at, duration_ms, entry_path, exit_path, country, region, device_type, browser, os, referrer_host, utm_source, utm_medium, utm_campaign, utm_term, utm_content, is_bounce.
- `events`: id (bigint), project_id, session_id, type, name, path, title, referrer, properties (jsonb), value (numeric), created_at. Partition by month once volume grows.
- `goals`: id, project_id, name, kind (`url` | `event`), match (text), value (numeric, optional).
- `funnels`: id, project_id, name, steps (jsonb array of step definitions).
- `reports`: id, project_id, name, kind, config (jsonb), created_by, created_at.
- `dashboards`: id, project_id, name, layout (jsonb), is_default.
- `alerts`: id, project_id, metric, threshold, comparator, channel (`email` | `webhook`), enabled.
- `annotations`: id, project_id, date, text (for marking a deploy or a campaign on charts).
- `connections`: id, project_id, provider (`github` | `vercel` | `netlify` | `supabase` | `railway` | `render`), external_id, secret_ref (points to the encrypted token or webhook secret), status, last_synced_at.
- `deployments`: id, project_id, connection_id, external_id (unique per connection), status (`building` | `succeeded` | `failed` | `cancelled`), environment, commit_sha, branch, url, started_at, finished_at.
- `monitors`: id, project_id, url, method, expected_status, interval_seconds (default 300), timeout_ms, enabled.
- `uptime_checks`: id, monitor_id, checked_at, up, status_code, response_ms, error.
- `service_metrics`: id, connection_id, metric, value, unit, recorded_at.
- `rollup_hourly` and `rollup_daily`: pre-aggregated counts by project, date or hour, path, referrer, country, device, and event name.

### 5.2 Event types

- `pageview`: path, title, referrer, UTM parameters.
- `heartbeat`: sent every 15 seconds while the tab is visible, to measure real time on page.
- `pageleave`: final time on page, exit flag.
- `click`: element tag, element id, text (trimmed, max 80 chars), href, and `data-track` value if present.
- `outbound`: external link clicked.
- `download`: file extension and URL of a downloaded file.
- `scroll`: depth milestones (25, 50, 75, 100 percent).
- `form_submit`: form id or name, success or failure. Never record field values.
- `error`: message, source file, line, and column (JS errors). Stack trace truncated and scrubbed.
- `vital`: Core Web Vitals (LCP, INP, CLS, FCP, TTFB) with rating.
- `custom`: any name the site sends through `paddie.track(name, props)`.
- `identify`: optional. Sets a user-provided non-personal id (for example a hashed id) for returning-user metrics.

## 6. Tracker (paddie.js)

### 6.1 Install

```html
<script defer src="https://YOUR-PADDIE-URL/paddie.js"
        data-key="pk_live_xxxxx"
        data-auto-clicks="true"
        data-track-spa="true"></script>
```

### 6.2 Public API

- `paddie.track(name, properties?)`: send a custom event.
- `paddie.pageview()`: manual pageview, for custom routers.
- `paddie.identify(id)`: attach a non-personal id.
- `paddie.optOut()` and `paddie.optIn()`: user-controlled opt-out, stored in localStorage.

### 6.3 Behavior

- Session id: random UUID stored in sessionStorage, expires after 30 minutes of inactivity.
- Visitor id (optional, off by default): random id in localStorage. Only used if `data-returning-users="true"`.
- Single-page apps: detect `history.pushState`, `replaceState`, and `popstate`.
- Time on page: counts visible time only, using the Page Visibility API. Stops during idle periods longer than 60 seconds without interaction.
- `navigator.sendBeacon` on `pagehide`, with `fetch` keepalive as fallback.
- Batching: queue events and send at most once per second.
- Bot filtering: skip `navigator.webdriver`, and known crawler user agents.
- Respect `Do Not Track` and `Global Privacy Control` headers by default.
- Element attributes: `data-track="signup-button"` names a click. Elements with `data-track-ignore` are skipped.
- Size budget: under 5 KB gzipped. Check it in CI.

## 7. Ingest function

- `POST /ingest` accepts a batch of events (max 50 per request) with the write key.
- Validate: write key exists and is not revoked, `Origin` header matches `allowed_origins`, payload schema, event type allowed, string lengths capped.
- Rate limit per write key and per session (for example 300 events per minute per write key).
- Derive country from the platform's request header, or from the browser's time zone where the platform sends none (Supabase Edge Functions do not). **Do not store the IP address.** Discard it after the request.
- Parse user agent into device type, browser, and OS, then discard the raw string if the parsed values are enough.
- Reject events with timestamps more than 24 hours in the past or in the future.
- Return 204 on success. Never return detail that helps an attacker.

## 8. Dashboard

### 8.1 Layout

- **Top bar:** project selector dropdown (top-left), global search (center), date range picker and compare toggle (right), a `+` button to add a project, notifications, and the account menu.
- **Left sidebar:** categories, each expandable. Scroll the sidebar to move between sections.
- **Main area:** a single scrollable page per category, with the most important numbers at the top.
- **Right drawer (optional):** details for a clicked row, path, or event.

### 8.2 Project selector

- Dropdown lists all projects with their favicon, name, and a live indicator (active visitors in the last 5 minutes).
- Keyboard: type to filter, arrow keys to move, Enter to select.
- "All projects" option shows a combined overview with a per-project breakdown.
- The `+` button opens "Add project": name, domain, timezone, currency, allowed origins. After saving, show the install snippet with a copy button and a "Verify installation" check that waits for the first event.

### 8.3 Sidebar categories and sections

1. **Overview:** headline numbers, live visitors, trend charts, top pages, top sources, goals summary, recent alerts.
2. **Realtime:** active visitors now, pages and events in the last 30 minutes, live event feed.
3. **Traffic**
   - Sources and channels (direct, organic search, referral, social, email, paid, unassigned).
   - Referrers, search queries when supplied by the connected platform.
   - Campaigns (UTM source, medium, campaign, term, content).
   - Landing pages and entry pages.
   - Geography: country, region, city where available.
4. **Behavior**
   - Pages and screens, with views, unique visitors, average time, entrances, exits, and bounce rate.
   - Path exploration (sankey diagram of next and previous pages).
   - Site search (if the site sends search events).
   - Events list with counts, unique users, and per-event trend.
   - Clicks: top clicked elements, by page.
   - Click heatmap: visualization of click coordinates on a page snapshot.
   - Scroll depth distribution.
   - Outbound links and downloads.
5. **Conversions**
   - Goals: URL and event goals, conversion rate, value, and trend.
   - Funnels: multi-step funnels with step-by-step drop-off.
   - Form submissions: success and failure rates per form.
6. **Audience**
   - Sessions, users (anonymous), new vs returning.
   - Session duration and engagement distribution.
   - Frequency: sessions per visitor.
   - Cohorts and retention: weekly cohort grid, day 1, day 7, and day 30 retention.
   - Visitor timeline: anonymous session journeys (no personal identifiers).
7. **Technology**
   - Devices (desktop, mobile, tablet), browsers, operating systems, screen sizes.
   - Language, where the browser provides it.
8. **Performance**
   - Core Web Vitals: LCP, INP, CLS, FCP, TTFB, with good, needs-improvement, and poor distribution.
   - Slowest pages by p75 and p95.
9. **Errors**
   - JavaScript errors grouped by message and source, with first seen, last seen, count, and affected sessions.
   - Failed form submissions.
10. **Monitoring** (Phase 8)
    - Uptime: current status, uptime percentage, response time, and incident history per monitored URL.
    - Deployments: history with status, branch, and commit. Failed builds stand out. Each one is marked on the charts.
    - Services: database size, usage, and health for connected providers, with the time of the last reading.
11. **Reports**
    - Saved reports, scheduled email reports (Phase 7), export to CSV.
    - Custom report builder: choose dimensions, metrics, filters, and a chart type.
12. **Dashboards**
    - Drag-and-drop widget dashboards, saved per project.
13. **Alerts**
    - Threshold alerts on any metric, delivered by email or webhook.
14. **Annotations**
    - Mark deploys, campaigns, and incidents on the timeline.
15. **Settings**
    - Project settings, install snippet, write keys (create, rotate, revoke), allowed origins, data retention, privacy and consent options, members and roles, data export, delete project data.
16. **Admin** (only for the owner)
    - Ingest health, event volume per project, errors in the pipeline.

### 8.4 Global search

- Search across: projects, pages, events, goals, reports, dashboards, and settings.
- Keyboard shortcut: `/` or `Cmd/Ctrl + K`.
- Typing a path (for example `/checkout`) shows its stats immediately.
- Recent searches and pinned items.

### 8.5 Metric cards

- Each card shows the value, the change versus the previous period (or the same period last year), an arrow, and a sparkline.
- Clicking a card opens its detailed report.
- Numbers use tabular figures, abbreviated with units (for example `12.4k`), with the exact value on hover.

### 8.6 Visual style

- Professional, data-dense, neutral palette. Light and dark mode.
- Consistent spacing and type scale, with a clear hierarchy: headline numbers, then charts, then tables.
- Charts: one color per series from a fixed palette, direct labels where possible, no chart junk, accessible contrast, and a table view available for every chart.
- Every chart can be exported as PNG or CSV.
- Empty states explain how to get data (for example, the install step with a copy button).
- Loading states use skeletons, not spinners, for layout stability.

### 8.7 Filters and segments

- Global filters: country, device, browser, source, campaign, path, and event properties.
- Save a filter set as a **segment** and reuse it across reports.
- Compare two segments side by side.

## 9. Privacy and compliance

- Cookieless by default. No cookies unless the site opts in to `data-returning-users`.
- Do not store IP addresses. Country and region come from request headers and are discarded at the edge.
- Respect Do Not Track and Global Privacy Control by default. The site owner can change this setting, but it is on by default.
- Never record form field values, passwords, or typed text.
- Redact emails, phone numbers, and card-like numbers from custom event properties and error messages before saving.
- Per-project data retention, default 13 months. Automated deletion through `pg_cron`.
- Data export (JSON and CSV) and project deletion are available in Settings.
- Consent mode: optionally hold events until the visitor accepts, through a JavaScript call the site makes after consent.
- Design for the Nigeria Data Protection Act 2023 and GDPR-style requests: a privacy notice template is provided in the docs, and the owner must confirm legal requirements for each client site.
- Keep a list of every personal data point collected, for the privacy notice.

## 10. Security

- Write keys are public by design and only insert events for their project.
- Dashboard data is protected by RLS on every table. Test that users cannot read other projects.
- The service role key lives only in server environment variables and Edge Function secrets.
- Allowed origins checked on every ingest request.
- Rate limits on ingest and on login.
- Input validation on every API route. Parameterized queries only.
- Content Security Policy on the dashboard. No inline scripts.
- Audit log for write key creation, rotation, revocation, and member changes.
- Dependency scanning in CI.

### 10.1 Connections

- Provider tokens and webhook secrets are encrypted at rest (Supabase Vault). The browser can write them but never read them back.
- Ask for read-only, least-privilege tokens. Where a provider only issues full-access tokens, say so on the connect screen.
- Verify every incoming webhook signature or secret before processing it. Ignore repeat deliveries.
- Uptime checks accept only public `http` and `https` addresses. Block private and internal addresses, including after redirects.
- Deleting a connection deletes its stored secret.

## 11. Performance targets

- Tracker: under 5 KB gzipped, under 1 ms average main-thread time per event.
- Ingest: p95 under 150 ms for a 50-event batch.
- Dashboard: first meaningful paint under 1.5 s on a typical 4G connection. Main queries read from rollups, under 300 ms p95.
- Rollups run hourly and daily. Raw event queries are limited to a 90-day window unless the user explicitly asks for more.
- Indexes on `(project_id, created_at)` and on common filter columns. Check query plans with EXPLAIN before adding each query.

## 12. Developer experience

- Monorepo: `apps/dashboard`, `apps/tracker`, `supabase/` (migrations, functions, tests), `packages/shared` (types and event schemas).
- Shared TypeScript types for events, so the tracker, ingest, and dashboard stay in sync.
- Seed script that creates a demo project with realistic data for development.
- `.env.example` documents every variable without real values.
- CI: lint, typecheck, unit tests, RLS tests, tracker size check, build.
- CHANGELOG.md updated at the end of every phase.

## 13. Pro-ready design (build the hooks now, sell later)

- Every project has a `plan` field and every feature checks a feature-flag function, such as `hasFeature(project, 'session_replay')`.
- Retention, number of projects, event volume caps, and report scheduling are all plan-driven settings, not hard-coded values.
- No billing code in v1. The hooks are there so billing can be added without restructuring the data.

## 14. Build phases and acceptance criteria

### Phase 0: Foundations
- Monorepo, CI, Supabase project, migrations for the core tables, RLS policies, seed script.
- **Done when:** migrations run clean from empty, RLS tests prove users can only see their own projects, CI is green.

### Phase 1: Collection
- Tracker with pageviews, heartbeats, SPA support, and outbound and download detection.
- Ingest function with validation, origin checks, rate limits, and country-only geography.
- **Done when:** one test site sends pageviews that appear in the events table within 5 seconds, time on page is correct when switching tabs, and a request from a non-allowed origin is rejected.

### Phase 2: Core dashboard
- Project selector, `+` add project flow with install verification, sidebar, Overview, Realtime, Traffic (sources, pages, geography), date range picker, metric cards.
- Rollups hourly and daily.
- **Done when:** the dashboard shows correct visitor, session, and pageview counts for a known test dataset, and dashboards load under the performance targets.

### Phase 3: Behavior
- Click tracking, `data-track` support, scroll depth, path exploration, events list, click heatmap.
- **Done when:** clicks on tagged and untagged elements are recorded correctly and the heatmap matches a known test page.

### Phase 4: Conversions
- Goals, funnels, form submissions, segments, annotations.
- **Done when:** a three-step funnel with a known test flow reports the exact drop-off numbers.

### Phase 5: Audience and technology
- Sessions, new vs returning (opt-in), engagement distribution, retention cohorts, devices, browsers, screen sizes.
- **Done when:** retention grid matches a hand-calculated test dataset.

### Phase 6: Performance and errors
- Core Web Vitals collection and charts, error grouping, failed form tracking.
- **Done when:** a deliberately thrown error groups correctly and Web Vitals percentiles match a known sample.

### Phase 7: Reports, alerts, and dashboards
- Custom report builder, saved reports, CSV and PNG export, drag-and-drop dashboards, threshold alerts by email and webhook, scheduled email reports.
- **Done when:** an alert fires within 5 minutes of crossing its threshold, and a scheduled report arrives on time.

### Phase 8: Connections and monitoring
- Deploy webhooks from GitHub, Vercel, and Netlify: deployments recorded, annotations created on the charts, alerts on failed builds. Vercel account webhooks need a Pro or Enterprise plan, so on Hobby take Vercel's deploy status from GitHub.
- Uptime checks for any website or API, with response time, incident history, and down and recovered alerts.
- Read-only API connections to Supabase, Railway, Render, and similar: database size, usage, and service health, where the provider offers them. Confirm what each API and plan allows before building its connector, and hide what it does not.
- **Done when:** a test deploy appears as an annotation within 1 minute, a failed build raises an alert, an unsigned webhook is rejected, a monitored URL that goes down raises an alert after two failed checks, and at least one service connection shows its database size.

### Phase 9: Stretch goals
- Session replay (privacy-first, with masking by default), ad platform import, mobile SDK, team invitations, public shareable read-only dashboards, plan enforcement.

## 15. Testing requirements

- Unit tests for every metric calculation, with a known dataset and expected numbers.
- RLS tests for every table.
- End-to-end test: install the tracker on a test page, perform actions, confirm the dashboard shows them.
- Tracker tests: session expiry, SPA navigation, visibility-based time, opt-out, DNT.
- Load test: 1,000 events per second on ingest without errors.

## 16. Documentation to produce

- README: what PADDIE is, quick start, install snippet.
- Install guide for common platforms: plain HTML, Next.js, React, WordPress, Shopify.
- API reference for the tracker and the ingest endpoint.
- Privacy notice template and a data inventory.
- Runbook: how to rotate a write key, how to delete project data, how to recover from an ingest outage.

## 17. Definition of done (whole project)

- All Phase 0 to 8 acceptance criteria pass.
- Tracker is under the size budget and passes tests on Chrome, Firefox, Safari, and Edge.
- Dashboard works on mobile and desktop.
- No secrets in the repository. No raw IP addresses in the database.
- README and install guide are complete.
