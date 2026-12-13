<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo.svg" alt="PADDIE" width="270">
</picture>


Self-hosted analytics for every website and app you own. The full specification is in [PADDIE.md](PADDIE.md) and the design decisions are in [DESIGN.md](DESIGN.md).

This repository currently holds the dashboard interface running on demo data. The database schema and access rules are in `supabase/`, but the dashboard does not use them yet. The tracker (`apps/tracker`) and its ingest function (`supabase/functions/paddie-ingest`) record real traffic. There is no sign-in yet, so the dashboard cannot show it.

## Run it

Requires Node 22.6 or newer and pnpm.

```sh
pnpm install
cp -n .env.example .env   # then fill in your values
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

## Collecting data

1. Apply the database changes (`pnpm db:apply`, below) and add `paddie` under Project Settings > Data API > Exposed schemas.
2. Deploy the function: `supabase functions deploy paddie-ingest --no-verify-jwt --use-api --project-ref <ref>`.
3. In the SQL editor, approve your account and create a project. Use your own values:

```sql
insert into paddie.creators (user_id)
select id from auth.users where email = 'you@example.com'
on conflict do nothing;

with p as (
  insert into paddie.projects (owner_id, name, slug, primary_domain, allowed_origins)
  select user_id, 'My site', 'my-site', 'example.com', array['https://example.com']
  from paddie.creators limit 1
  returning id
)
insert into paddie.project_keys (project_id) select id from p returning write_key;
```

4. Host `apps/dashboard/public/paddie.js` (built by `pnpm --filter @paddie/tracker build`) and add to the site:

```html
<script defer src="https://YOUR-PADDIE-URL/paddie.js"
        data-key="pk_live_xxxxx"
        data-api="https://<ref>.supabase.co/functions/v1/paddie-ingest"></script>
```

The tracker sends page views, visible time on page, in-page navigation, outbound links and downloads. It exposes `paddie.track`, `pageview`, `identify`, `optOut` and `optIn`, honours Do Not Track and Global Privacy Control, and ignores automated browsers.

## Database

The schema and Row Level Security rules are in `supabase/migrations`, and the access tests in `supabase/tests`. Running them locally needs the [Supabase CLI](https://supabase.com/docs/guides/cli) and Docker (or a compatible runtime).

```sh
pnpm seed          # writes 14 days of demo data to supabase/seed.sql
pnpm db:start      # first run: applies the migrations, then loads the seed
pnpm db:reset      # later: rebuild from empty
pnpm test:db       # access rule tests
```

### Sharing a hosted project

PADDIE keeps all its tables in the `paddie` schema, so it can live in a Supabase project that other apps use. Apply its migrations with:

```sh
supabase link --project-ref <ref>
pnpm db:apply
```

Do not run `supabase db push`, `supabase db reset --linked`, `supabase migration repair` or `supabase config push` against a shared project: they act on the whole project, including the other apps.

The seed creates a demo owner, `dev@example.com` unless `SEED_OWNER_EMAIL` is set. Never load it into a database that holds real data.
