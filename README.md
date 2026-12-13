# PADDIE

Self-hosted analytics for every website and app you own. The full specification is in [PADDIE.md](PADDIE.md) and the design decisions are in [DESIGN.md](DESIGN.md).

This repository currently holds the dashboard interface running on demo data. There is no tracker, ingest function, database or sign-in yet.

## Run it

Requires Node 22.6 or newer and pnpm.

```sh
pnpm install
pnpm dev          # http://localhost:3000
```

## Check it

```sh
pnpm lint
pnpm typecheck
pnpm test         # unit tests, including colour contrast
pnpm test:e2e     # Playwright smoke tests (uses installed Chrome outside CI)
pnpm screenshots  # writes docs/screenshots
```

## Data

All data access goes through the `DataSource` type in `apps/dashboard/src/data/source.ts`. `apps/dashboard/src/data/index.ts` picks the implementation; today it is the deterministic demo source in `data/seed`. Projects you add and settings you change are stored in your browser's local storage.

`pnpm seed 30` writes the last 30 days of demo sessions to `apps/dashboard/seed-output` as newline-delimited JSON.
