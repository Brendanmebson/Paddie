<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo.svg" alt="PADDIE" width="270">
</picture>


Self-hosted analytics for every website and app you own. The full specification is in [PADDIE.md](PADDIE.md) and the design decisions are in [DESIGN.md](DESIGN.md).

The tracker (`apps/tracker`) and its ingest function (`supabase/functions/paddie-ingest`) record traffic. The dashboard (`apps/dashboard`) signs you in and shows Overview, Realtime, Traffic, Behavior, Conversions, Audience, Technology, Performance, Errors, Reports, Dashboards, Alerts and Annotations from that data. Settings and Admin arrive later. Without Supabase settings, or with `NEXT_PUBLIC_PADDIE_DEMO=1`, it runs on demo data with no sign-in.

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
pnpm test:e2e     # Playwright smoke tests on the demo (uses installed Chrome outside CI)
pnpm test:live    # tracker and signed-in dashboard against a local Supabase
pnpm screenshots  # writes docs/screenshots
```

## Data

All data access goes through the `DataSource` type in `apps/dashboard/src/data/source.ts`. `apps/dashboard/src/data/index.ts` picks the implementation: `data/supabase` when Supabase is configured, otherwise the deterministic demo in `data/seed`, which keeps your changes in the browser's local storage.

Figures come from hourly and daily rollups (`supabase/migrations`), which are brought up to date when a report is read and every five minutes if `pg_cron` is installed. Filtered views are computed from raw data.

- **Visitors** are counted per browser tab session unless the site sets `data-returning-users="true"`, or calls `paddie.identify(id)` with an id of its own that names nobody.
- **New** visitors are those seen for the first time in the project. Retention counts only recognised visitors: a cohort is the week a visitor was first seen, and day 1, 7 and 30 are 24 hour periods counted from that first visit.
- **Bounce** is a session with one page view that lasted under 10 seconds.

## Signing in

Sign-in is by email and password. **Create an account** on the sign-in screen opens the dashboard at once: no verification email is sent, so nothing proves that an address belongs to the person using it. The account is created on the server, which needs `SUPABASE_SECRET_KEY`, and no Supabase Auth setting has to change.

An account that already exists in the Supabase project signs in with its password. One without a password (made for the earlier email link) can be given one with `pnpm user:password`. On a shared project the account, and its password, are the same for every app on it.

A new account sees only the projects it owns or belongs to, and can create projects only if listed in `paddie.creators`.

## Alerts and scheduled reports

Once a minute the database checks alerts against the last hour or 24 hours, and builds any report that is due: daily for the day before, on Mondays for the week before, on the 1st for the month before, at the chosen hour in the project's time zone. What is due is delivered by the `paddie-notify` function:

```bash
supabase functions deploy paddie-notify --no-verify-jwt --use-api --project-ref <ref>
```

`pnpm db:apply` tells the database where that function is. **Webhooks** receive a JSON POST with the figures and a readable `text` line, and must be public `https` addresses.

**Email** goes through Mailco, which needs a domain verified in Resend and these settings on its side: `RESEND_API_KEY`, `SYSTEM_SEND_FROM` and `SYSTEM_SEND_SECRET`. Then point PADDIE at it:

```bash
supabase secrets set PADDIE_MAIL_URL=https://<mailco>/api/system/send PADDIE_MAIL_SECRET=<the same secret> --project-ref <ref>
```

Until then, anything due by email is recorded under Alerts > Deliveries as not set up.

## Monitoring

The Monitoring section holds uptime checks, deploys and connected services. It needs real data.

- **Uptime.** Add a public `http` or `https` address. It is checked as often as every minute, counts as down after two failed checks in a row, and as back at the first good one. Addresses that lead into private networks are refused, after redirects too.
- **Deploys.** Add a GitHub, Vercel or Netlify connection; the form says where to paste its webhook URL and secret. Unsigned deliveries are rejected. Finished production deploys become annotations. Vercel account webhooks need a Pro or Enterprise plan, so on Hobby connect GitHub.
- **Services.** A Supabase connection takes a project ref and an access token, and reads database size, open connections and service health every 15 minutes. Use a scoped token with the Database read and Project Settings read permissions where you can: a classic token has full access to the account.
- **Alerts.** "Failed deploy" and "Site down or back up" are alert rules like any other, delivered by webhook or email.

Tokens and secrets are kept in Supabase Vault. The dashboard can store one and cannot read it back.

It needs two more functions, deployed without JWT checks because each proves its callers itself:

```sh
supabase functions deploy paddie-hooks --no-verify-jwt --use-api --project-ref <ref>
supabase functions deploy paddie-monitor --no-verify-jwt --use-api --project-ref <ref>
```

## Session replay

Off until the project's owner switches it on under Replays. It is a separate script, added after the tracking snippet; the Replays page shows it ready to copy.

```sh
supabase functions deploy paddie-replay --no-verify-jwt --use-api --project-ref <ref>
```

- **Masked by default.** Text and form fields are replaced, and images, video, canvas and frames are left out, before anything leaves the visitor's browser. `data-paddie-unmask` shows the text of one part; `data-paddie-block` leaves one out.
- **Limits.** Recordings are kept 14 days, at most 8 MB for a visit and 100 MB for a project. They are stored in the database, so on a shared project they use its space.
- It honours the same opt-outs as the tracker. Say in your privacy notice that visits are recorded.

## Team and sharing

- **Invitations.** The owner creates a link for an email address, as editor or viewer, and sends it themselves; PADDIE sends no email for it. It works once, for seven days, for an account with that address. Addresses are not verified yet, so treat the link as a secret.
- **Public page.** The owner can create a link to a read-only summary: totals, top pages, sources, countries and devices. Anyone with the link sees it until sharing is stopped. The dashboard's server needs `SUPABASE_SECRET_KEY` to draw it.

## Ad spend

Under Traffic, upload the daily campaign CSV exported from Google Ads or Meta, with Day, Campaign and Cost (or Amount spent) columns. Campaigns are matched to `utm_campaign`, giving cost per session and per conversion. Uploading the same days again replaces them. Amounts are read as the project's currency; nothing is converted.

## Plans

Replay, sharing, teams and ad import are each switched per plan in `paddie_private.plan_features`. Every plan has all four today. No usage limits are enforced by plan and there is no billing.

## Collecting data

1. Apply the database changes (`pnpm db:apply`, below) and add `paddie` under Project Settings > Data API > Exposed schemas.
2. Deploy the function: `supabase functions deploy paddie-ingest --no-verify-jwt --use-api --project-ref <ref>`.
3. In the SQL editor, approve your account:

```sql
insert into paddie.creators (user_id)
select id from auth.users where email = 'you@example.com'
on conflict do nothing;
```

Then sign in and use the **+** button to add a project. It shows the snippet and checks for the first event.

4. Host `apps/dashboard/public/paddie.js` (built by `pnpm --filter @paddie/tracker build`) and add to the site:

```html
<script defer src="https://YOUR-PADDIE-URL/paddie.js"
        data-key="pk_live_xxxxx"
        data-api="https://<ref>.supabase.co/functions/v1/paddie-ingest"></script>
```

The tracker sends page views, visible time on page, in-page navigation, clicks, scroll depth, form submissions, outbound links, downloads, JavaScript errors and Core Web Vitals.

- Name a click with `data-track="signup-button"`. Add `data-track-ignore` to leave an element out, or `data-auto-clicks="false"` on the script to record only named ones.
- Text is read only from buttons, links and labels, never from form fields or other content.
- A form is reported by its `data-track`, `name` or `id`, with whether it was submitted or rejected by the browser. Nothing typed into it is read. A form your server or script turns down still counts as submitted. `data-track-ignore` or `data-track-forms="false"` turns this off.
- Uncaught errors and unhandled rejections are reported with their file, line and a shortened stack, at most ten for a page load. Query strings are removed from addresses, and ingest removes email addresses and card and phone numbers. Errors thrown before the tracker loads are not seen. `data-track-errors="false"` turns this off.
- LCP, INP, CLS, FCP and TTFB are measured for the page a visit loads, not for later in-page navigations. A browser that cannot measure one leaves it out. `data-track-vitals="false"` turns this off.
- Report site searches with `paddie.track("search", { term })` to see them under Site search.

It exposes `paddie.track`, `pageview`, `identify`, `optOut` and `optIn`, honours Do Not Track and Global Privacy Control, and ignores automated browsers.

## Goals and funnels

- A goal or funnel step is either a page path, matched exactly, or an event name: a `paddie.track` name, a `data-track` name, or a form's name. Events sent with `{ ok: false }` do not count.
- A session counts once for each goal. If its events carry a `value`, that is used in place of the goal's own.
- A funnel step counts only after the steps before it, in order, within one session.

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
