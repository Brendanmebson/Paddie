# Changelog

## Unreleased

### Phase 0: Foundations

Added

- Supabase project files with migrations for the core tables in PADDIE.md section 5.1, plus an audit log.
- Row Level Security on every table, with owner, editor and viewer roles, and 68 pgTAP tests.
- `pnpm seed` now writes `supabase/seed.sql` (it replaces the earlier JSON output).
- CI job that applies the migrations to an empty database, loads the seed and runs the access tests.

Still to confirm

- CI has not run yet.

Checked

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
