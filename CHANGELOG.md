# Changelog

## Unreleased

### Dashboard interface (demo data)

Added

- Monorepo with `apps/dashboard` (Next.js) and `packages/shared` (event and vital types).
- Fifteen sections from PADDIE.md section 8.3, with project selector, global search, date ranges, comparison, filters, saved segments and segment comparison.
- Add project flow with validation, install snippet and installation check.
- Charts with table view, PNG and CSV export; tables with sorting, filtering and pagination; skeleton and empty states.
- Light, dark and system themes; a single data layer with a deterministic seed source.
- Content Security Policy with per-request script nonces.
- Vitest unit and contrast tests, Playwright smoke tests, CI workflow.

Not included

- Tracker, ingest function, database, sign-in, alert delivery and scheduled reports.
