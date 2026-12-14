-- Phase 9: plan features, team invitations, public share links, imported ad spend and session replay.

-- Which features each plan has. Every plan has everything for now: deleting a row switches one off.
create table paddie_private.plan_features (
  plan text not null,
  feature text not null check (feature in ('replay', 'sharing', 'team', 'ad_import')),
  primary key (plan, feature)
);
insert into paddie_private.plan_features
select plan, feature
from unnest(array['free', 'pro']) plan, unnest(array['replay', 'sharing', 'team', 'ad_import']) feature;

create function paddie.has_feature(p_project uuid, p_feature text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from paddie.projects p
    join paddie_private.plan_features f on f.plan = p.plan
    where p.id = p_project and f.feature = p_feature)
$$;

-- Team invitations. The link is the proof; only its hash is kept.
create table paddie.invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^\s@,]+@[^\s@,]+\.[^\s@,]+$' and char_length(email) <= 254),
  role text not null check (role in ('editor', 'viewer')),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  unique (project_id, email)
);

create function paddie.invite(p_project uuid, p_email text, p_role text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if p_project not in (select paddie_private.project_ids(array['owner'])) or not paddie.has_feature(p_project, 'team') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  -- Inviting someone again replaces the earlier link.
  insert into paddie.invitations (project_id, email, role, token_hash)
  values (p_project, lower(trim(p_email)), p_role, encode(sha256(convert_to(token, 'utf8')), 'hex'))
  on conflict (project_id, email) do update
    set role = excluded.role, token_hash = excluded.token_hash, created_at = now(), expires_at = now() + interval '7 days';
  return token;
end
$$;

-- Returns the project joined. The signed-in account must use the address that was invited.
create function paddie.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  found paddie.invitations;
  mine text;
begin
  select lower(u.email) into mine from auth.users u where u.id = auth.uid();
  if mine is null then
    raise exception 'Sign in first.' using errcode = 'insufficient_privilege';
  end if;
  select * into found from paddie.invitations i
  where i.token_hash = encode(sha256(convert_to(p_token, 'utf8')), 'hex') and i.expires_at > now()
  for update;
  if found.id is null then
    raise exception 'This invitation has expired or was already used.' using errcode = 'no_data_found';
  end if;
  if found.email <> mine then
    raise exception 'This invitation was sent to another email address. Sign in with that one.' using errcode = 'insufficient_privilege';
  end if;
  insert into paddie.project_members (project_id, user_id, role) values (found.project_id, auth.uid(), found.role)
  on conflict (project_id, user_id) do nothing;
  delete from paddie.invitations where id = found.id;
  return found.project_id;
end
$$;

-- Who has access, with addresses, which the dashboard cannot otherwise read.
create function paddie.members(p_project uuid)
returns table (user_id uuid, email text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, u.email::text, m.role
  from paddie.project_members m join auth.users u on u.id = m.user_id
  where m.project_id = p_project and p_project in (select paddie_private.project_ids())
  order by case m.role when 'owner' then 0 when 'editor' then 1 else 2 end, u.email
$$;

-- A public read-only page for a project, found by an unguessable token.
create table paddie.shares (
  project_id uuid primary key references paddie.projects (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);

create function paddie.share(p_project uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  made text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if p_project not in (select paddie_private.project_ids(array['owner'])) or not paddie.has_feature(p_project, 'sharing') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into paddie.shares (project_id, token) values (p_project, made) on conflict (project_id) do nothing;
  return (select token from paddie.shares where project_id = p_project);
end
$$;

-- Everything the public page shows: totals only, nothing about any one visitor.
create function paddie.shared_report(p_token text, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p paddie.projects;
  days integer := case when p_days in (7, 30, 90) then p_days else 30 end;
  today date;
  starts timestamptz[];
  result jsonb;
  d text;
begin
  select pr.* into p from paddie.shares s join paddie.projects pr on pr.id = s.project_id where s.token = p_token;
  if p.id is null or not paddie.has_feature(p.id, 'sharing') then
    return null;
  end if;
  today := (now() at time zone p.timezone)::date;
  select array_agg((today - n)::timestamp at time zone p.timezone order by n desc) into starts
  from generate_series(0, days - 1) n;

  select jsonb_build_object('name', p.name, 'domain', p.primary_domain, 'timezone', p.timezone, 'days', days,
    'totals', (select jsonb_build_object('users', r.users, 'sessions', r.sessions, 'pageviews', r.pageviews,
        'bounces', r.bounces, 'duration_ms', r.duration_ms)
      from paddie.report(p.id, starts, now(), 'total') r),
    'series', (select jsonb_agg(jsonb_build_object('at', (extract(epoch from starts[n]) * 1000)::bigint,
        'sessions', coalesce(r.sessions, 0), 'pageviews', coalesce(r.pageviews, 0)) order by n)
      from generate_series(1, days) n
      left join paddie.report(p.id, starts, now(), 'total', true) r on r.bucket = n))
  into result;

  foreach d in array array['path', 'channel', 'referrer', 'country', 'device'] loop
    result := result || jsonb_build_object(d, (
      select coalesce(jsonb_agg(jsonb_build_object('key', t.key, 'sessions', t.sessions, 'pageviews', t.pageviews)), '[]')
      from (select r.key, r.sessions, r.pageviews from paddie.report(p.id, array[starts[1]], now(), d) r
            order by r.sessions desc, r.key limit 10) t));
  end loop;
  return result;
end
$$;

-- Ad spend uploaded from Google Ads or Meta, in the project's currency.
create table paddie.ad_spend (
  project_id uuid not null references paddie.projects (id) on delete cascade,
  date date not null,
  platform text not null check (platform in ('google', 'meta', 'other')),
  campaign text not null check (char_length(campaign) between 1 and 200),
  spend numeric not null check (spend >= 0),
  clicks integer not null default 0 check (clicks >= 0),
  impressions integer not null default 0 check (impressions >= 0),
  primary key (project_id, date, platform, campaign)
);

-- Spend per campaign, beside what those visitors did. Campaigns are matched on utm_campaign, ignoring case.
create function paddie.ad_report(p_project uuid, p_from timestamptz, p_to timestamptz)
returns table (platform text, campaign text, spend numeric, clicks bigint, impressions bigint, sessions bigint, converted bigint)
language sql
stable
set search_path = ''
as $$
  with zone as (select timezone from paddie.projects where id = p_project),
  spent as (
    select a.platform, a.campaign, sum(a.spend) as spend, sum(a.clicks) as clicks, sum(a.impressions) as impressions
    from paddie.ad_spend a, zone
    where a.project_id = p_project
      and a.date >= (p_from at time zone zone.timezone)::date
      and a.date <= ((p_to - interval '1 millisecond') at time zone zone.timezone)::date
    group by 1, 2
  ),
  visits as (
    select lower(s.utm_campaign) as campaign, count(*) as sessions,
      count(*) filter (where exists (
        select 1 from paddie.events e join paddie.goals g on g.project_id = e.project_id and (
          (g.kind = 'url' and e.type = 'pageview' and e.path = g.match)
          or (g.kind = 'event' and e.type <> 'pageview' and e.name = g.match and e.properties ->> 'ok' is distinct from 'false'))
        where e.project_id = p_project and e.session_id = s.id)) as converted
    from paddie.sessions s
    where s.project_id = p_project and s.started_at >= p_from and s.started_at < p_to and s.utm_campaign is not null
    group by 1
  )
  -- A campaign named the same on two platforms cannot be told apart by utm_campaign, so both show its visits.
  select s.platform, s.campaign, s.spend, s.clicks, s.impressions, coalesce(v.sessions, 0), coalesce(v.converted, 0)
  from spent s left join visits v on v.campaign = lower(s.campaign)
  order by s.spend desc, s.campaign
$$;

-- Session replay: off until the owner switches it on for a project.
alter table paddie.projects add column replay boolean not null default false;
grant update (replay) on paddie.projects to authenticated;

create table paddie.replays (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  session_key text not null check (char_length(session_key) <= 64),
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  bytes integer not null default 0,
  unique (project_id, session_key)
);
create index on paddie.replays (project_id, started_at);

create table paddie.replay_chunks (
  id bigint generated always as identity primary key,
  replay_id uuid not null references paddie.replays (id) on delete cascade,
  project_id uuid not null references paddie.projects (id) on delete cascade,
  events jsonb not null
);
create index on paddie.replay_chunks (replay_id, id);

-- The database may be shared, so recordings are capped: 8 MB a session, 100 MB a project, 14 days.
create function paddie.replay_ingest(p_key text, p_origin text, p_session text, p_events jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_replay uuid;
  size integer := octet_length(p_events::text);
begin
  select k.project_id into v_project
  from paddie.project_keys k
  join paddie.projects p on p.id = k.project_id
  where k.write_key = p_key and k.revoked_at is null and p.replay
    and lower(p_origin) in (select lower(rtrim(o, '/')) from unnest(p.allowed_origins) o);
  if v_project is null or not paddie.has_feature(v_project, 'replay') then
    return 'forbidden';
  end if;
  if paddie_private.over_limit('replay:' || p_key, ceil(size / 1024.0)::integer, 20480) then
    return 'limited';
  end if;
  if (select coalesce(sum(bytes), 0) from paddie.replays where project_id = v_project) + size > 104857600 then
    return 'full';
  end if;

  insert into paddie.replays as r (project_id, session_key, bytes) values (v_project, p_session, size)
  on conflict (project_id, session_key) do update set bytes = r.bytes + excluded.bytes, last_at = now()
    where r.bytes + excluded.bytes <= 8388608
  returning r.id into v_replay;
  if v_replay is null then
    return 'full';
  end if;
  insert into paddie.replay_chunks (replay_id, project_id, events) values (v_replay, v_project, p_events);
  return 'ok';
end
$$;

-- Recordings with what is known about each session.
create function paddie.replay_list(p_project uuid)
returns table (
  id uuid, started_at timestamptz, last_at timestamptz, bytes integer,
  country text, device_type text, browser text, entry_path text
)
language sql
stable
set search_path = ''
as $$
  select r.id, r.started_at, r.last_at, r.bytes, s.country, s.device_type, s.browser, s.entry_path
  from paddie.replays r
  left join paddie.sessions s on s.project_id = r.project_id and s.session_key = r.session_key
  where r.project_id = p_project
  order by r.started_at desc
  limit 100
$$;

do $$
declare t text;
begin
  foreach t in array array['invitations', 'shares', 'ad_spend', 'replays', 'replay_chunks'] loop
    execute format('alter table paddie.%I enable row level security', t);
    execute format('revoke all on table paddie.%I from anon, authenticated', t);
    execute format('grant all on table paddie.%I to service_role', t);
  end loop;
end
$$;

grant select (id, project_id, email, role, created_at, expires_at), delete on paddie.invitations to authenticated;
create policy "owner reads" on paddie.invitations for select to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner'])));
create policy "owner cancels" on paddie.invitations for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner'])));

grant select, delete on paddie.shares to authenticated;
create policy "owner reads" on paddie.shares for select to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner'])));
create policy "owner stops" on paddie.shares for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner'])));

grant select, insert, update, delete on paddie.ad_spend to authenticated;
create policy "members read" on paddie.ad_spend for select to authenticated
  using (project_id in (select paddie_private.project_ids()));
create policy "editors insert" on paddie.ad_spend for insert to authenticated
  with check (project_id in (select paddie_private.project_ids(array['owner', 'editor'])) and paddie.has_feature(project_id, 'ad_import'));
create policy "editors update" on paddie.ad_spend for update to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])))
  with check (project_id in (select paddie_private.project_ids(array['owner', 'editor'])) and paddie.has_feature(project_id, 'ad_import'));
create policy "editors delete" on paddie.ad_spend for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));

grant select, delete on paddie.replays to authenticated;
create policy "members read" on paddie.replays for select to authenticated
  using (project_id in (select paddie_private.project_ids()));
create policy "editors delete" on paddie.replays for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));
grant select on paddie.replay_chunks to authenticated;
create policy "members read" on paddie.replay_chunks for select to authenticated
  using (project_id in (select paddie_private.project_ids()));

-- The minute job, now also clearing old recordings and dead invitations.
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
  delete from paddie.replays where started_at < now() - interval '14 days';
  delete from paddie.invitations where expires_at < now();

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
  paddie.has_feature(uuid, text), paddie.invite(uuid, text, text), paddie.accept_invitation(text), paddie.members(uuid),
  paddie.share(uuid), paddie.shared_report(text, integer), paddie.ad_report(uuid, timestamptz, timestamptz),
  paddie.replay_ingest(text, text, text, jsonb), paddie.replay_list(uuid)
  from public;
grant execute on function
  paddie.has_feature(uuid, text), paddie.invite(uuid, text, text), paddie.accept_invitation(text), paddie.members(uuid),
  paddie.share(uuid), paddie.ad_report(uuid, timestamptz, timestamptz), paddie.replay_list(uuid)
  to authenticated, service_role;
-- The public page and the recorder's endpoint go through the server, which holds the secret key.
grant execute on function paddie.shared_report(text, integer), paddie.replay_ingest(text, text, text, jsonb) to service_role;
