# Changelog

## Unreleased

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
