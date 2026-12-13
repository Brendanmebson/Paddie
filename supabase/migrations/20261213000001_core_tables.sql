-- Core tables from PADDIE.md section 5.1. Access rules are in the next migration.
-- Everything lives in the paddie schema, so PADDIE can share a Supabase project without touching other apps.

create schema if not exists paddie;

create table paddie.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  name text not null check (char_length(name) between 1 and 80),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  primary_domain text not null check (char_length(primary_domain) between 1 and 253),
  allowed_origins text[] not null default '{}',
  timezone text not null default 'UTC',
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  plan text not null default 'free' check (plan in ('free', 'pro')),
  retention_days integer not null default 395 check (retention_days between 1 and 3650),
  created_at timestamptz not null default now(),
  unique (owner_id, slug)
);

create table paddie.project_keys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  -- Public by design: it can only add events to its own project.
  write_key text not null unique default 'pk_live_' || replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index on paddie.project_keys (project_id);

create table paddie.project_members (
  project_id uuid not null references paddie.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  primary key (project_id, user_id)
);
create index on paddie.project_members (user_id);

create table paddie.sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  session_key text not null check (char_length(session_key) <= 64),
  -- Only set when a project opts in to returning-user metrics (section 6.3).
  visitor_id text check (char_length(visitor_id) <= 64),
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  entry_path text,
  exit_path text,
  country text,
  region text,
  city text,
  device_type text check (device_type in ('desktop', 'mobile', 'tablet')),
  browser text,
  os text,
  screen text,
  language text,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_term text,
  utm_content text,
  is_bounce boolean not null default true,
  unique (project_id, session_key),
  unique (project_id, id)
);
create index on paddie.sessions (project_id, started_at);

create table paddie.events (
  id bigint generated always as identity primary key,
  project_id uuid not null references paddie.projects (id) on delete cascade,
  session_id uuid not null,
  type text not null check (type in (
    'pageview', 'heartbeat', 'pageleave', 'click', 'outbound', 'download',
    'scroll', 'form_submit', 'error', 'vital', 'custom', 'identify'
  )),
  name text check (char_length(name) <= 200),
  path text check (char_length(path) <= 2048),
  title text check (char_length(title) <= 300),
  referrer text check (char_length(referrer) <= 2048),
  properties jsonb not null default '{}',
  value numeric,
  created_at timestamptz not null default now(),
  -- An event cannot point at another project's session.
  foreign key (project_id, session_id) references paddie.sessions (project_id, id) on delete cascade
);
create index on paddie.events (project_id, created_at);
create index on paddie.events (project_id, type, created_at);
create index on paddie.events (project_id, path, created_at);
create index on paddie.events (project_id, session_id);

create table paddie.goals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null check (kind in ('url', 'event')),
  match text not null check (char_length(match) between 1 and 2048),
  value numeric
);
create index on paddie.goals (project_id);

create table paddie.funnels (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array')
);
create index on paddie.funnels (project_id);

create table paddie.reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null check (kind in ('bar', 'line', 'table')),
  config jsonb not null default '{}',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on paddie.reports (project_id);

create table paddie.dashboards (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  layout jsonb not null default '[]' check (jsonb_typeof(layout) = 'array'),
  is_default boolean not null default false
);
create index on paddie.dashboards (project_id);
create unique index on paddie.dashboards (project_id) where is_default;

create table paddie.alerts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  metric text not null,
  comparator text not null check (comparator in ('above', 'below')),
  threshold numeric not null,
  channel text not null check (channel in ('email', 'webhook')),
  target text not null check (char_length(target) <= 2048),
  enabled boolean not null default true
);
create index on paddie.alerts (project_id);

create table paddie.annotations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  date date not null,
  text text not null check (char_length(text) between 1 and 300),
  tag text not null default 'deploy' check (tag in ('deploy', 'campaign', 'incident'))
);
create index on paddie.annotations (project_id, date);

-- Pre-aggregated counts. '' means "not broken down by this column". Filled from Phase 2.
create table paddie.rollup_hourly (
  project_id uuid not null references paddie.projects (id) on delete cascade,
  bucket timestamptz not null,
  path text not null default '',
  referrer_host text not null default '',
  country text not null default '',
  device_type text not null default '',
  event_name text not null default '',
  sessions integer not null default 0,
  pageviews integer not null default 0,
  events integer not null default 0,
  value numeric not null default 0,
  primary key (project_id, bucket, path, referrer_host, country, device_type, event_name)
);

create table paddie.rollup_daily (
  project_id uuid not null references paddie.projects (id) on delete cascade,
  bucket date not null,
  path text not null default '',
  referrer_host text not null default '',
  country text not null default '',
  device_type text not null default '',
  event_name text not null default '',
  sessions integer not null default 0,
  pageviews integer not null default 0,
  events integer not null default 0,
  value numeric not null default 0,
  primary key (project_id, bucket, path, referrer_host, country, device_type, event_name)
);

-- Key creation, rotation, revocation and member changes (section 10).
create table paddie.audit_log (
  id bigint generated always as identity primary key,
  project_id uuid not null references paddie.projects (id) on delete cascade,
  actor_id uuid,
  action text not null,
  target text not null,
  created_at timestamptz not null default now()
);
create index on paddie.audit_log (project_id, created_at);
