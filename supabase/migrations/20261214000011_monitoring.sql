-- Phase 8: deploys reported by signed webhooks, uptime checks, and readings from connected services.
-- Tokens and webhook secrets live in Supabase Vault. The dashboard can store one and never read it.

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension if not exists supabase_vault;
  end if;
end
$$;

create table paddie.connections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  provider text not null check (provider in ('github', 'vercel', 'netlify', 'supabase')),
  name text not null check (char_length(name) between 1 and 120),
  -- For Supabase, the project ref that is read.
  external_id text check (char_length(external_id) <= 100),
  -- 'waiting' until the first delivery or reading arrives.
  status text not null default 'waiting' check (status in ('waiting', 'ok', 'error')),
  error text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  constraint connections_supabase_ref check (provider <> 'supabase' or coalesce(external_id ~ '^[a-z]{20}$', false))
);
create index on paddie.connections (project_id);

create table paddie_private.connection_secrets (
  connection_id uuid primary key references paddie.connections (id) on delete cascade,
  secret_id uuid not null,
  next_sync_at timestamptz not null default now()
);

create table paddie.deployments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  connection_id uuid not null references paddie.connections (id) on delete cascade,
  external_id text not null check (char_length(external_id) <= 200),
  status text not null check (status in ('building', 'succeeded', 'failed', 'cancelled')),
  environment text check (char_length(environment) <= 100),
  commit_sha text check (char_length(commit_sha) <= 64),
  branch text check (char_length(branch) <= 200),
  url text check (char_length(url) <= 500),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (connection_id, external_id)
);
create index on paddie.deployments (project_id, started_at);

create table paddie.monitors (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  url text not null check (url ~ '^https?://' and char_length(url) <= 2048),
  method text not null default 'GET' check (method in ('GET', 'HEAD')),
  expected_status integer not null default 200 check (expected_status between 100 and 599),
  interval_seconds integer not null default 300 check (interval_seconds between 60 and 86400),
  timeout_ms integer not null default 10000 check (timeout_ms between 1000 and 30000),
  enabled boolean not null default true
);
create index on paddie.monitors (project_id);

create table paddie_private.monitor_state (
  monitor_id uuid primary key references paddie.monitors (id) on delete cascade,
  next_check_at timestamptz not null default now(),
  fails integer not null default 0,
  first_failed_at timestamptz
);

create table paddie.uptime_checks (
  id bigint generated always as identity primary key,
  project_id uuid not null references paddie.projects (id) on delete cascade,
  monitor_id uuid not null references paddie.monitors (id) on delete cascade,
  checked_at timestamptz not null default now(),
  up boolean not null,
  status_code integer,
  response_ms integer,
  error text
);
create index on paddie.uptime_checks (monitor_id, checked_at);

create table paddie.incidents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  monitor_id uuid not null references paddie.monitors (id) on delete cascade,
  -- The first failed check, not the one that confirmed it.
  started_at timestamptz not null,
  ended_at timestamptz,
  error text
);
create index on paddie.incidents (monitor_id, started_at);
create unique index on paddie.incidents (monitor_id) where ended_at is null;

create table paddie.service_metrics (
  id bigint generated always as identity primary key,
  project_id uuid not null references paddie.projects (id) on delete cascade,
  connection_id uuid not null references paddie.connections (id) on delete cascade,
  metric text not null check (char_length(metric) <= 60),
  value numeric not null,
  unit text not null check (unit in ('bytes', 'count', 'health')),
  recorded_at timestamptz not null default now()
);
create index on paddie.service_metrics (connection_id, metric, recorded_at);

do $$
declare t text;
begin
  foreach t in array array['connections', 'deployments', 'monitors', 'uptime_checks', 'incidents', 'service_metrics'] loop
    execute format('alter table paddie.%I enable row level security', t);
    execute format('revoke all on table paddie.%I from anon, authenticated', t);
    execute format('grant all on table paddie.%I to service_role', t);
    execute format('grant select on paddie.%I to authenticated', t);
    execute format('create policy "members read" on paddie.%I for select to authenticated '
      'using (project_id in (select paddie_private.project_ids()))', t);
  end loop;
end
$$;

-- A connection is made through paddie.connect, so that its secret goes straight to the vault.
grant delete on paddie.connections to authenticated;
create policy "editors delete" on paddie.connections for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));

grant insert, update, delete on paddie.monitors to authenticated;
create policy "editors insert" on paddie.monitors for insert to authenticated
  with check (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));
create policy "editors update" on paddie.monitors for update to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])))
  with check (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));
create policy "editors delete" on paddie.monitors for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));

-- p_id lets the dashboard show the webhook's address before saving, which Vercel needs to issue the secret.
create function paddie.connect(p_project uuid, p_provider text, p_name text, p_external text, p_secret text, p_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  made uuid;
begin
  if p_project not in (select paddie_private.project_ids(array['owner', 'editor'])) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(char_length(p_secret), 0) not between 8 and 500 then
    raise exception 'the secret or token must be 8 to 500 characters' using errcode = 'check_violation';
  end if;
  insert into paddie.connections (id, project_id, provider, name, external_id)
  values (coalesce(p_id, gen_random_uuid()), p_project, p_provider, p_name, nullif(p_external, '')) returning id into made;
  insert into paddie_private.connection_secrets (connection_id, secret_id) values (made, vault.create_secret(p_secret));
  return made;
end
$$;

-- Deleting a connection, or its project, deletes the stored secret.
create function paddie_private.forget_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return null;
end
$$;
create trigger forget_secret after delete on paddie_private.connection_secrets
for each row execute function paddie_private.forget_secret();

-- Alerts for things that happen rather than numbers that cross a line.
alter table paddie.alerts drop constraint alerts_metric;
alter table paddie.alerts add constraint alerts_metric check (metric in ('users', 'sessions', 'pageviews', 'bounceRate',
  'avgDuration', 'pagesPerSession', 'conversions', 'conversionRate', 'revenue', 'newUsers', 'deployFailed', 'monitorDown'));
alter table paddie.notifications drop constraint notifications_kind_check;
alter table paddie.notifications add constraint notifications_kind_check check (kind in ('alert', 'report', 'deploy', 'uptime'));

-- Queues one notification for each enabled rule of this kind.
create function paddie_private.raise_event(p_project uuid, p_metric text, p_kind text, p_payload jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into paddie.notifications (project_id, alert_id, kind, channel, target, payload)
  select a.project_id, a.id, p_kind, a.channel, a.target, p_payload || jsonb_build_object('type', p_kind, 'project', p.name)
  from paddie.alerts a join paddie.projects p on p.id = a.project_id
  where a.project_id = p_project and a.metric = p_metric and a.enabled
$$;

-- A finished production deploy marks the charts; a failed one of any kind raises the alert.
create function paddie_private.deployment_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  what text := coalesce(nullif(new.branch, ''), 'a build') || coalesce(' (' || left(nullif(new.commit_sha, ''), 7) || ')', '');
begin
  if new.status not in ('succeeded', 'failed') or (tg_op = 'UPDATE' and old.status = new.status) then
    return null;
  end if;
  if coalesce(new.environment, '') = '' or new.environment ~* '^prod' then
    insert into paddie.annotations (project_id, date, text, tag)
    select p.id, (coalesce(new.finished_at, now()) at time zone p.timezone)::date,
      left(case new.status when 'failed' then 'Deploy failed: ' else 'Deployed ' end || what, 300), 'deploy'
    from paddie.projects p where p.id = new.project_id;
  end if;
  if new.status = 'failed' then
    perform paddie_private.raise_event(new.project_id, 'deployFailed', 'deploy', jsonb_build_object(
      'environment', new.environment, 'branch', new.branch, 'commit', left(new.commit_sha, 7), 'url', new.url));
  end if;
  return null;
end
$$;
create trigger deployment_changed after insert or update on paddie.deployments
for each row execute function paddie_private.deployment_changed();

-- What the hooks function needs to check a signature.
create function paddie.hook_secret(p_connection uuid)
returns table (provider text, secret text)
language sql
security definer
set search_path = ''
as $$
  select c.provider, v.decrypted_secret::text
  from paddie.connections c
  join paddie_private.connection_secrets s on s.connection_id = c.id
  join vault.decrypted_secrets v on v.id = s.secret_id
  where c.id = p_connection and c.provider <> 'supabase'
$$;

-- p_deployment is null for a delivery that is signed but is not about a deploy, such as GitHub's ping.
create function paddie.record_deployment(p_connection uuid, p_deployment jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  project uuid;
begin
  update paddie.connections set status = 'ok', error = null, last_synced_at = now()
  where id = p_connection returning project_id into project;
  if project is null or p_deployment is null then
    return;
  end if;
  insert into paddie.deployments as d
    (project_id, connection_id, external_id, status, environment, commit_sha, branch, url, finished_at)
  values (project, p_connection, left(p_deployment ->> 'id', 200), p_deployment ->> 'status',
    left(p_deployment ->> 'environment', 100), left(p_deployment ->> 'commit', 64), left(p_deployment ->> 'branch', 200),
    left(p_deployment ->> 'url', 500), case when p_deployment ->> 'status' <> 'building' then now() end)
  on conflict (connection_id, external_id) do update set
    status = excluded.status,
    environment = coalesce(excluded.environment, d.environment),
    commit_sha = coalesce(excluded.commit_sha, d.commit_sha),
    branch = coalesce(excluded.branch, d.branch),
    url = coalesce(excluded.url, d.url),
    finished_at = coalesce(d.finished_at, excluded.finished_at)
  -- Deliveries can arrive late or twice: a finished deploy does not go back to building.
  where excluded.status <> 'building' or d.status = 'building';
end
$$;

-- What is due for the monitor function. Handing it out moves its next turn on.
create function paddie.claim_checks(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  monitors jsonb;
  services jsonb;
begin
  if p_secret is distinct from (select value from paddie_private.settings where key = 'notify_secret') then
    raise exception 'wrong secret' using errcode = 'insufficient_privilege';
  end if;

  insert into paddie_private.monitor_state (monitor_id) select id from paddie.monitors on conflict do nothing;
  with due as (
    select s.monitor_id from paddie_private.monitor_state s join paddie.monitors m on m.id = s.monitor_id
    -- A few seconds early counts, or a check every minute would run every other minute.
    where m.enabled and s.next_check_at <= now() + interval '10 seconds'
    order by s.next_check_at limit 25 for update of s skip locked
  ), moved as (
    update paddie_private.monitor_state s set next_check_at = now() + m.interval_seconds * interval '1 second'
    from due, paddie.monitors m
    where s.monitor_id = due.monitor_id and m.id = s.monitor_id
    returning m.id, m.url, m.method, m.expected_status, m.timeout_ms
  )
  select coalesce(jsonb_agg(to_jsonb(moved)), '[]') into monitors from moved;

  with due as (
    select s.connection_id from paddie_private.connection_secrets s join paddie.connections c on c.id = s.connection_id
    where c.provider = 'supabase' and s.next_sync_at <= now()
    order by s.next_sync_at limit 10 for update of s skip locked
  ), moved as (
    update paddie_private.connection_secrets s set next_sync_at = now() + interval '15 minutes'
    from due where s.connection_id = due.connection_id
    returning s.connection_id, s.secret_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'ref', c.external_id, 'token', v.decrypted_secret)), '[]')
  into services
  from moved
  join paddie.connections c on c.id = moved.connection_id
  join vault.decrypted_secrets v on v.id = moved.secret_id;

  return jsonb_build_object('monitors', monitors, 'services', services);
end
$$;

-- A site is down after two failed checks in a row, and back at the first good one.
create function paddie.record_check(
  p_monitor uuid, p_up boolean, p_status integer default null, p_ms integer default null, p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m paddie.monitors;
  failures integer;
  since timestamptz;
  began timestamptz;
begin
  select * into m from paddie.monitors where id = p_monitor;
  if m.id is null then
    return;
  end if;
  insert into paddie.uptime_checks (project_id, monitor_id, up, status_code, response_ms, error)
  values (m.project_id, m.id, p_up, p_status, p_ms, left(p_error, 300));

  insert into paddie_private.monitor_state (monitor_id) values (m.id) on conflict do nothing;
  update paddie_private.monitor_state
  set fails = case when p_up then 0 else fails + 1 end,
    first_failed_at = case when p_up then null else coalesce(first_failed_at, now()) end
  where monitor_id = m.id
  returning fails, first_failed_at into failures, since;

  if p_up then
    update paddie.incidents set ended_at = now() where monitor_id = m.id and ended_at is null returning started_at into began;
    if began is not null then
      perform paddie_private.raise_event(m.project_id, 'monitorDown', 'uptime', jsonb_build_object(
        'url', m.url, 'state', 'recovered', 'minutes', round(extract(epoch from now() - began) / 60)));
    end if;
  elsif failures >= 2 then
    insert into paddie.incidents (project_id, monitor_id, started_at, error)
    values (m.project_id, m.id, since, left(p_error, 300))
    on conflict (monitor_id) where ended_at is null do nothing;
    if found then
      perform paddie_private.raise_event(m.project_id, 'monitorDown', 'uptime', jsonb_build_object(
        'url', m.url, 'state', 'down', 'error', left(p_error, 300)));
    end if;
  end if;
end
$$;

-- p_readings is [{"metric", "value", "unit"}]. p_error says why there are none, or not all of them.
create function paddie.record_metrics(p_connection uuid, p_readings jsonb, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  project uuid;
begin
  update paddie.connections
  set status = case when p_error is null then 'ok' else 'error' end, error = left(p_error, 300),
    last_synced_at = case when jsonb_array_length(p_readings) > 0 then now() else last_synced_at end
  where id = p_connection returning project_id into project;
  if project is null then
    return;
  end if;
  insert into paddie.service_metrics (project_id, connection_id, metric, value, unit)
  select project, p_connection, r ->> 'metric', (r ->> 'value')::numeric, r ->> 'unit'
  from jsonb_array_elements(p_readings) r;
end
$$;

-- Uptime and response time for each monitor, over the chart's buckets.
create function paddie.uptime(p_project uuid, p_starts timestamptz[], p_to timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'url', m.url, 'enabled', m.enabled, 'interval', m.interval_seconds,
    'checks', t.checks, 'upChecks', t.up_checks, 'averageMs', t.average, 'p95Ms', t.p95,
    'lastAt', (extract(epoch from l.checked_at) * 1000)::bigint, 'lastUp', l.up, 'lastStatus', l.status_code, 'lastError', l.error,
    'down', exists (select 1 from paddie.incidents i where i.monitor_id = m.id and i.ended_at is null),
    'series', (
      select jsonb_agg(s.average order by s.n) from (
        select b.n, round(avg(c.response_ms)) as average
        from generate_series(1, cardinality(p_starts)) b (n)
        left join paddie.uptime_checks c on c.monitor_id = m.id and c.up
          and c.checked_at >= p_starts[1] and c.checked_at < p_to and width_bucket(c.checked_at, p_starts) = b.n
        group by b.n) s)
  ) order by m.url), '[]')
  from paddie.monitors m
  cross join lateral (
    select count(*) as checks, count(*) filter (where up) as up_checks,
      round(avg(response_ms) filter (where up)) as average,
      percentile_disc(0.95) within group (order by response_ms) filter (where up) as p95
    from paddie.uptime_checks where monitor_id = m.id and checked_at >= p_starts[1] and checked_at < p_to
  ) t
  left join lateral (
    select * from paddie.uptime_checks where monitor_id = m.id order by checked_at desc, id desc limit 1
  ) l on true
  where m.project_id = p_project
$$;

-- The minute job, now also waking the monitor function when something is due.
create or replace function paddie_private.tick()
returns void
language plpgsql
set search_path = ''
as $$
declare
  url text;
  headers jsonb;
begin
  perform paddie_private.evaluate_alerts();
  perform paddie_private.queue_reports();
  delete from paddie.notifications where created_at < now() - interval '90 days';
  delete from paddie.uptime_checks where checked_at < now() - interval '90 days';
  delete from paddie.service_metrics where recorded_at < now() - interval '90 days';

  select value into url from paddie_private.settings where key = 'notify_url';
  if url is null or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  headers := jsonb_build_object('content-type', 'application/json',
    'x-paddie-secret', (select value from paddie_private.settings where key = 'notify_secret'));

  if exists (select 1 from paddie.notifications where sent_at is null and attempts < 5 and next_attempt_at <= now()) then
    perform net.http_post(url := url, body := '{}'::jsonb, headers := headers);
  end if;
  if exists (select 1 from paddie.monitors m left join paddie_private.monitor_state s on s.monitor_id = m.id
      where m.enabled and coalesce(s.next_check_at, now()) <= now() + interval '10 seconds')
    or exists (select 1 from paddie_private.connection_secrets s join paddie.connections c on c.id = s.connection_id
      where c.provider = 'supabase' and s.next_sync_at <= now())
  then
    perform net.http_post(url := replace(url, 'paddie-notify', 'paddie-monitor'), body := '{}'::jsonb, headers := headers);
  end if;
end
$$;

revoke all on function
  paddie.connect(uuid, text, text, text, text, uuid),
  paddie_private.forget_secret(),
  paddie_private.raise_event(uuid, text, text, jsonb),
  paddie_private.deployment_changed(),
  paddie.hook_secret(uuid),
  paddie.record_deployment(uuid, jsonb),
  paddie.claim_checks(text),
  paddie.record_check(uuid, boolean, integer, integer, text),
  paddie.record_metrics(uuid, jsonb, text),
  paddie.uptime(uuid, timestamptz[], timestamptz)
  from public;
grant execute on function paddie.connect(uuid, text, text, text, text, uuid), paddie.uptime(uuid, timestamptz[], timestamptz)
  to authenticated, service_role;
grant execute on function
  paddie.hook_secret(uuid), paddie.record_deployment(uuid, jsonb), paddie.claim_checks(text),
  paddie.record_check(uuid, boolean, integer, integer, text), paddie.record_metrics(uuid, jsonb, text)
  to service_role;
