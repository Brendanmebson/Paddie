# Changelog

## Unreleased

### Phase 9: Replay, sharing, team and ad spend

Added

- Session replay with `paddie-replay.js` and the `paddie-replay` function, off until switched on, with text, fields and images masked in the browser.
- Team invitations by link, as editor or viewer.
- Public read-only summary pages.
- Ad spend uploaded from Google Ads or Meta CSV exports, matched to campaigns.
- Plan switches for these four features. All are on for every plan.

Not built

- The mobile SDK.

### Phase 8: Connections and monitoring

Added

- A Monitoring section: uptime checks with response times and incidents, deployment history, connected services.
- Signed deploy webhooks from GitHub, Vercel and Netlify, with annotations on the charts.
- A read-only Supabase connection: database size, open connections and service health.
- Alert rules for a failed deploy and for a site going down or coming back.
- The `paddie-hooks` and `paddie-monitor` functions. Secrets are stored in Supabase Vault.

### Phase 7: Reports, alerts and dashboards

Added

- Saved reports, custom dashboards and alert rules on real data.
- Alerts checked every minute against the last hour or 24 hours, delivered by webhook or email, with a history of what was sent.
- Reports sent daily, weekly or monthly.
- The `paddie-notify` function. Email is handed to Mailco and stays off until Mailco can send.

### Sign-in with email and password

Changed

- Sign-in uses email and password in place of the emailed link. Anyone can create an account and is in the dashboard at once, with no verification email yet.
- `pnpm user:password` gives an account made before this a password.

### Phase 6: Performance and errors

Added

- The tracker reports JavaScript errors and the five Core Web Vitals. 4.9 KB gzipped, against a limit of 5 KB.
- The Performance section on real data: p75 and p95, the good, needs work and poor shares, a p75 chart and the slowest pages.
- The Errors section on real data: errors grouped by message and place, with first seen, last seen, count, affected sessions and the latest stack, and failed form submissions.
- `data-track-errors` and `data-track-vitals`.
- 11 pgTAP tests with a known sample, browser tests for errors and measurements, and unit tests.

Changed

- Speed measurements are left out of the Realtime feed.

Note

- The tracker has about 60 bytes left of its budget. The next addition needs it minified, which needs a build tool.

### Phase 5: Audience and technology

Added

- The Audience section on real data: new and returning visitors, session length, sessions per visitor, weekly retention cohorts, day 1, 7 and 30 retention, and visitor timelines.
- The Technology section: devices, browsers, operating systems, screen sizes and languages.
- New visitors on Overview.
- `paddie.identify(id)` now recognises a visitor across sessions. Before, it was recorded and unused.
- 12 pgTAP tests, including a retention grid worked out by hand.

Note

- Returning visitors and retention need `data-returning-users="true"` or `paddie.identify`. Without either, the Audience screen says so.

### Phase 4: Conversions

Added

- Goals and funnels on real data, and conversion rate on Overview.
- The tracker records form submissions, and forms the browser rejects. 3.8 KB gzipped.
- Saved segments and segment comparison.
- Annotations, shown on the daily charts.
- `data-track-forms`.
- A `paddie.segments` table, 12 pgTAP tests for a known flow, browser tests for forms, and a signed-in test that saves each item through the screens.

Changed

- The signed-in test builds before it sends its visits, so a slow build cannot age them out of the live figures.

Known limit

- A form turned down by the site's own script or server counts as submitted. Only the browser's own checks count as a failure.

Checked

- Tracker browser tests, unit tests, SQL tests, lint and typecheck pass locally.
- The signed-in test passes locally against a stand-in for Supabase that runs the real migrations. CI runs it against Supabase itself.

### Phase 3: Behavior

Added

- The tracker records clicks, with their position, and how far down each page was seen. 3.6 KB gzipped.
- The Behavior section reads real data: pages, path exploration, site search, events, clicked elements, click heatmap, scroll depth, outbound links and downloads.
- `data-track`, `data-track-ignore` and `data-auto-clicks`.
- 14 pgTAP tests for a known page, browser tests for what a click records and where, and unit tests for the joining of projects.

Different from PADDIE.md

- The heatmap plots positions on a plain outline. Taking a snapshot of another site's page needs a screenshot service.
- Positions are shown for one kind of device at a time, as layouts differ.
- Click text is read only from buttons, links and labels, so that page content and typed text are never stored.

Checked

- All 14 tracker browser tests, unit tests, lint and typecheck pass locally.
- The 14 behavior tests pass on the hosted Postgres, run inside a transaction that was rolled back.
- Not run locally, for lack of disk space: the build, the demo browser tests and the signed-in browser test. CI runs all three.

### Phase 2: Core dashboard

Added

- Sign-in by email link. No accounts are created, and signing out leaves other apps on the same Supabase project signed in.
- Overview, Realtime and Traffic (channels, referrers, campaigns, landing pages, countries) read real data, with date ranges, comparison and filters.
- Adding a project creates its write key, shows the install snippet and waits for the first event.
- Hourly and daily rollups, refreshed on read and by `pg_cron` every five minutes. Every metric is defined once, so rollups and raw data agree.
- `@supabase/supabase-js` and `@supabase/ssr`.
- 18 pgTAP tests for counts on a known dataset, unit tests for the row mapping, and a signed-in browser test.

Different from PADDIE.md

- Sign-in was not assigned to a phase; it is part of this one.
- Sections from later phases say when they arrive instead of showing demo figures. Goals, alerts and saved segments are hidden until then.
- Region, city and search queries are not collected, so only countries are shown.

Checked

- The 18 reporting tests pass on the hosted Postgres, run inside a transaction that was rolled back.
- With 50,000 synthetic sessions in an in-process Postgres, unfiltered queries took a median of 4 to 114 ms (target 300 ms). A 30-day view filtered by country took 614 ms, because filters read raw data.

### Phase 1: Collection

Added

- `apps/tracker`: page views, heartbeats, visible-time tracking, single-page navigation, outbound and download links. 2.8 KB gzipped, with the 5 KB budget checked on every build.
- `paddie-ingest` edge function and `paddie.ingest` database function: validation, origin and key checks, rate limits, country only, redaction of emails, phone and card numbers.
- Only accounts listed in `paddie.creators` can create projects.
- Unit, browser, pgTAP and end-to-end tests.

Different from PADDIE.md

- Country comes from the browser's time zone, because Supabase does not pass its country header to functions. It is approximate, and the IP address is never used.
- The function is named `paddie-ingest`, because the Supabase project can be shared.
- Limits are 6,000 events a minute per write key and 300 per session. The spec's example of 300 per key would refuse a site with a few dozen visitors.
- The install snippet needs `data-api`, as the function is not served from the dashboard's address.

### Phase 0: Foundations

Added

- Supabase project files with migrations for the core tables in PADDIE.md section 5.1, plus an audit log.
- Row Level Security on every table, with owner, editor and viewer roles, and 68 pgTAP tests.
- `pnpm seed` now writes `supabase/seed.sql` (it replaces the earlier JSON output).
- CI job that applies the migrations to an empty database, loads the seed and runs the access tests.

Checked

- CI is green, including the database job against a real local Supabase.
- Both migrations are applied to a shared Supabase project, in the `paddie` schema (`pnpm db:apply`). All 68 access tests passed there, and the other apps' schema, grants, policies and user count were unchanged.

### Dashboard interface (demo data)

Added

- Monorepo with `apps/dashboard` (Next.js) and `packages/shared` (event and vital types).
- Fifteen sections from PADDIE.md section 8.3, with project selector, global search, date ranges, comparison, filters, saved segments and segment comparison.
- Add project flow with validation, install snippet and installation check.
- Charts with table view, PNG and CSV export; tables with sorting, filtering and pagination; skeleton and empty states.
- Colour coding by metric, channel, device, browser and section, checked for colour-blind separation.
- Project favicons, company logos for referrers, browsers and systems, and a few solid pills and rounded buttons.
- Light, dark and system themes; a single data layer with a deterministic seed source.
- Content Security Policy with per-request script nonces.
- Vitest unit and contrast tests, Playwright smoke tests, CI workflow.

Not included

- Tracker, ingest function, database, sign-in, alert delivery and scheduled reports.
