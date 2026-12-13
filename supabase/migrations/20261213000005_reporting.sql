-- Phase 2: hourly and daily rollups, and the functions the dashboard reads.
-- Every metric is defined once, in paddie_private.facts. Rollups are its saved output, so a
-- figure read from a rollup and one computed from raw data cannot disagree.

-- The Phase 0 placeholders have never been written to.
drop table paddie.rollup_hourly, paddie.rollup_daily;

do $$
declare t text;
begin
  foreach t in array array['rollup_hourly', 'rollup_daily'] loop
    execute format($table$
      create table paddie.%I (
        project_id uuid not null references paddie.projects (id) on delete cascade,
        -- Start of the hour or day in the project's time zone.
        bucket timestamptz not null,
        dimension text not null default 'total',
        key text not null default '',
        sessions integer not null default 0,
        -- Sessions with no visitor id. Each is its own visitor, so these can be added up.
        anonymous integer not null default 0,
        -- Visitor ids, only present when a project opts in. Kept so that visitors are not counted twice.
        visitor_ids text[] not null default '{}',
        pageviews integer not null default 0,
        bounces integer not null default 0,
        duration_ms bigint not null default 0,
        entrances integer not null default 0,
        exits integer not null default 0,
        primary key (project_id, dimension, bucket, key)
      )$table$, t);
    execute format('alter table paddie.%I enable row level security', t);
    execute format('revoke all on table paddie.%I from anon, authenticated', t);
    execute format('grant all on table paddie.%I to service_role', t);
    execute format('grant select on paddie.%I to authenticated', t);
    execute format(
      'create policy "members read" on paddie.%I for select to authenticated '
      'using (project_id in (select paddie_private.project_ids()))', t);
  end loop;
end
$$;

create index on paddie.sessions (project_id, last_seen_at);

-- Hours whose rollups are out of date.
create table paddie.rollup_dirty (
  project_id uuid not null references paddie.projects (id) on delete cascade,
  hour timestamptz not null,
  primary key (project_id, hour)
);
alter table paddie.rollup_dirty enable row level security;
revoke all on table paddie.rollup_dirty from anon, authenticated;
grant all on table paddie.rollup_dirty to service_role;

create function paddie_private.mark_dirty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- "do update" rather than "do nothing": it locks the row, so a refresh waits for this write to commit.
  if tg_op <> 'DELETE' then
    insert into paddie.rollup_dirty (project_id, hour)
    select p.id, date_trunc('hour', new.started_at, p.timezone) from paddie.projects p where p.id = new.project_id
    on conflict (project_id, hour) do update set hour = excluded.hour;
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.started_at <> old.started_at) then
    insert into paddie.rollup_dirty (project_id, hour)
    select p.id, date_trunc('hour', old.started_at, p.timezone) from paddie.projects p where p.id = old.project_id
    on conflict (project_id, hour) do update set hour = excluded.hour;
  end if;
  return null;
end
$$;

create trigger rollup_dirty after insert or update or delete on paddie.sessions
for each row execute function paddie_private.mark_dirty();

create function paddie_private.channel(p_referrer text, p_source text, p_medium text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(coalesce(p_medium, '')) in ('cpc', 'ppc', 'cpm', 'paid', 'paidsearch', 'paid_search', 'display', 'banner',
      'paidsocial', 'paid_social', 'paid-social') then 'Paid'
    when lower(coalesce(p_medium, '')) = 'email' or lower(coalesce(p_source, '')) in ('email', 'newsletter')
      or coalesce(p_referrer, '') ~* '^(mail\.google\.com|mail\.yahoo\.com|outlook\.live\.com)$' then 'Email'
    when lower(coalesce(p_medium, '')) in ('social', 'social-media', 'social_media')
      or coalesce(p_referrer, '') ~* '(^|\.)(facebook\.com|instagram\.com|t\.co|x\.com|twitter\.com|linkedin\.com|lnkd\.in|reddit\.com|youtube\.com|tiktok\.com|pinterest\.com|whatsapp\.com|t\.me|threads\.net|news\.ycombinator\.com)$'
      or lower(coalesce(p_source, '')) in ('facebook', 'instagram', 'twitter', 'x', 'linkedin', 'reddit', 'youtube', 'tiktok',
        'whatsapp', 'telegram') then 'Social'
    when lower(coalesce(p_medium, '')) = 'organic'
      or coalesce(p_referrer, '') ~* '(^|\.)(google\.[a-z]{2,3}(\.[a-z]{2})?|bing\.com|duckduckgo\.com|yahoo\.com|yandex\.[a-z]{2,3}|baidu\.com|ecosia\.org|search\.brave\.com|startpage\.com)$'
      then 'Organic search'
    when p_referrer is not null or lower(coalesce(p_medium, '')) = 'referral' then 'Referral'
    when p_source is null and p_medium is null then 'Direct'
    else 'Unassigned'
  end
$$;

-- Figures for sessions that started in [p_from, p_to), per bucket and per dimension value.
create function paddie_private.facts(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_unit text, p_filters jsonb default '{}',
  -- Null works out every dimension, which is what the rollups store.
  p_only text default null
)
returns table (
  bucket timestamptz, dimension text, key text, sessions integer, anonymous integer, visitor_ids text[],
  pageviews integer, bounces integer, duration_ms bigint, entrances integer, exits integer
)
language sql
stable
set search_path = ''
as $$
  with found as (
    select s.id, s.visitor_id, date_trunc(p_unit, s.started_at, p.timezone) as bucket,
      s.entry_path, s.exit_path, s.country, s.device_type, s.browser, s.os, s.screen, s.language,
      -- A visit referred by the site itself (with or without "www") has no referrer.
      nullif(s.referrer_host, regexp_replace(p.primary_domain, '^www\.', '')) as referrer_host,
      s.utm_source, s.utm_medium, s.utm_campaign, s.utm_term, s.utm_content,
      s.duration_ms, s.is_bounce and s.duration_ms < 10000 as bounce
    from paddie.sessions s
    join paddie.projects p on p.id = s.project_id
    where s.project_id = p_project and s.started_at >= p_from and s.started_at < p_to
      and (p_filters ->> 'country' is null or s.country = p_filters ->> 'country')
      and (p_filters ->> 'device' is null or s.device_type = p_filters ->> 'device')
      and (p_filters ->> 'browser' is null or s.browser = p_filters ->> 'browser')
      and (p_filters ->> 'campaign' is null or s.utm_campaign = p_filters ->> 'campaign')
      and (p_filters ->> 'path' is null or exists (
        select 1 from paddie.events e
        where e.project_id = p_project and e.session_id = s.id and e.type = 'pageview' and e.path = p_filters ->> 'path'))
      and (p_filters ->> 'event' is null or exists (
        select 1 from paddie.events e
        where e.project_id = p_project and e.session_id = s.id and e.name = p_filters ->> 'event'))
  ),
  s as (
    select * from (
      select found.*, paddie_private.channel(referrer_host, utm_source, utm_medium) as channel from found
    ) named
    where p_filters ->> 'channel' is null or channel = p_filters ->> 'channel'
  ),
  -- Each page view starts a visit; the heartbeats and leave event after it carry the time spent so far.
  marked as (
    select e.session_id, e.type, e.path, e.properties,
      count(*) filter (where e.type = 'pageview') over (partition by e.session_id order by e.created_at, e.id) as visit
    from paddie.events e
    join s on s.id = e.session_id
    where e.project_id = p_project and e.type in ('pageview', 'heartbeat', 'pageleave')
  ),
  visits as (
    select session_id,
      max(path) filter (where type = 'pageview') as path,
      coalesce(max(
        -- Properties come from the visitor's browser, so anything but a sensible number is ignored.
        case when jsonb_typeof(properties -> 'ms') = 'number'
          then least(greatest((properties ->> 'ms')::numeric, 0), 86400000) end
      ) filter (where type <> 'pageview'), 0) as ms
    from marked
    where visit > 0
    group by session_id, visit
  ),
  per_page as (
    select session_id, path, count(*) as views, sum(ms) as ms from visits where path is not null group by 1, 2
  ),
  per_session as (
    select session_id, sum(views) as views from per_page group by 1
  ),
  lines as (
    select s.bucket, d.dimension, d.key, s.visitor_id, coalesce(v.views, 0) as views, s.bounce,
      s.duration_ms::numeric as ms, 0 as entrance, 0 as exit
    from s
    left join per_session v on v.session_id = s.id
    cross join lateral (values
      ('total', ''), ('channel', s.channel), ('referrer', s.referrer_host), ('country', s.country),
      ('device', s.device_type), ('browser', s.browser), ('os', s.os), ('screen', s.screen),
      ('language', s.language), ('entry', s.entry_path), ('exit', s.exit_path), ('source', s.utm_source),
      ('medium', s.utm_medium), ('campaign', s.utm_campaign), ('term', s.utm_term), ('content', s.utm_content)
    ) as d (dimension, key)
    where (d.dimension = 'total' or d.key <> '') and (p_only is null or d.dimension = p_only)
    union all
    select s.bucket, 'path', t.path, s.visitor_id, t.views,
      s.bounce and s.entry_path is not distinct from t.path, t.ms,
      (s.entry_path is not distinct from t.path)::integer, (s.exit_path is not distinct from t.path)::integer
    from s
    join per_page t on t.session_id = s.id
    where p_only is null or p_only = 'path'
  )
  select bucket, dimension, key,
    count(*)::integer,
    (count(*) filter (where visitor_id is null))::integer,
    coalesce(array_agg(distinct visitor_id) filter (where visitor_id is not null), '{}'),
    sum(views)::integer,
    (count(*) filter (where bounce))::integer,
    sum(ms)::bigint,
    sum(entrance)::integer,
    sum(exit)::integer
  from lines
  group by bucket, dimension, key
$$;

-- Brings a project's rollups up to date.
create function paddie_private.refresh(p_project uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  zone text;
  hours timestamptz[];
  days timestamptz[];
begin
  -- One refresh per project at a time; the next caller finds nothing left to do.
  perform pg_advisory_xact_lock(hashtextextended('paddie:' || p_project, 0));

  with gone as (delete from paddie.rollup_dirty where project_id = p_project returning hour)
  select array_agg(hour) into hours from gone;
  if hours is null then
    return;
  end if;
  select timezone into zone from paddie.projects where id = p_project;
  select array_agg(distinct date_trunc('day', h, zone)) into days from unnest(hours) h;

  delete from paddie.rollup_hourly where project_id = p_project and bucket = any (hours);
  insert into paddie.rollup_hourly
  select p_project, f.* from unnest(hours) h
  cross join lateral paddie_private.facts(p_project, h, h + interval '1 hour', 'hour') f;

  delete from paddie.rollup_daily where project_id = p_project and bucket = any (days);
  insert into paddie.rollup_daily
  select p_project, f.* from unnest(days) d
  -- 26 hours then back to midnight, so that 23 and 25 hour days come out right.
  cross join lateral paddie_private.facts(p_project, d, date_trunc('day', d + interval '26 hours', zone), 'day') f;
end
$$;

create function paddie_private.refresh_all()
returns void
language sql
security definer
set search_path = ''
as $$
  select paddie_private.refresh(project_id) from (select distinct project_id from paddie.rollup_dirty) d
$$;

-- A new time zone moves every hour and day boundary.
create function paddie_private.rebuild_rollups()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from paddie.rollup_hourly where project_id = new.id;
  delete from paddie.rollup_daily where project_id = new.id;
  delete from paddie.rollup_dirty where project_id = new.id;
  insert into paddie.rollup_dirty (project_id, hour)
  select distinct new.id, date_trunc('hour', started_at, new.timezone) from paddie.sessions where project_id = new.id;
  return null;
end
$$;

create trigger rebuild_rollups after update of timezone on paddie.projects
for each row when (old.timezone is distinct from new.timezone) execute function paddie_private.rebuild_rollups();

-- Figures for one project. p_starts are the start instants of the chart's buckets, ascending.
-- Bucket 0 in the result is the whole range; 1 onwards match p_starts.
create function paddie.report(
  p_project uuid, p_starts timestamptz[], p_to timestamptz, p_dimension text,
  p_series boolean default false, p_filters jsonb default '{}'
)
returns table (
  bucket integer, key text, users bigint, sessions bigint, pageviews bigint, bounces bigint,
  duration_ms bigint, entrances bigint, exits bigint
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  zone text;
  unit text;
  -- Rollups answer up to here; anything after it is computed from raw data.
  tail timestamptz;
begin
  -- Access rules apply to this read, so someone else's project returns nothing.
  select p.timezone into zone from paddie.projects p where p.id = p_project;
  if zone is null then
    return;
  end if;

  if p_filters = '{}'::jsonb then
    perform paddie_private.refresh(p_project);
    select case
      when bool_and(date_trunc('day', t, zone) = t) then 'day'
      when bool_and(date_trunc('hour', t, zone) = t) then 'hour'
    end into unit
    from unnest(p_starts) t;
  end if;

  tail := case
    when unit is null then p_starts[1]
    when p_to >= now() - interval '2 minutes' then p_to
    else greatest(date_trunc(unit, p_to, zone), p_starts[1])
  end;

  return query
  with found as (
    select r.bucket, r.key, r.sessions, r.anonymous, r.visitor_ids, r.pageviews, r.bounces, r.duration_ms, r.entrances, r.exits
    from paddie.rollup_daily r
    where unit = 'day' and r.project_id = p_project and r.dimension = p_dimension
      and r.bucket >= p_starts[1] and r.bucket < tail
    union all
    select r.bucket, r.key, r.sessions, r.anonymous, r.visitor_ids, r.pageviews, r.bounces, r.duration_ms, r.entrances, r.exits
    from paddie.rollup_hourly r
    where unit = 'hour' and r.project_id = p_project and r.dimension = p_dimension
      and r.bucket >= p_starts[1] and r.bucket < tail
    union all
    select r.bucket, r.key, r.sessions, r.anonymous, r.visitor_ids, r.pageviews, r.bounces, r.duration_ms, r.entrances, r.exits
    from paddie_private.facts(p_project, tail, p_to, coalesce(unit, 'hour'), p_filters, p_dimension) r
  ),
  sliced as (
    select width_bucket(greatest(f.bucket, p_starts[1]), p_starts) as slot, f.* from found f
  ),
  sums as (
    select slot, key, sum(sessions) as sessions, sum(anonymous) as anonymous, sum(pageviews) as pageviews,
      sum(bounces) as bounces, sum(duration_ms) as duration_ms, sum(entrances) as entrances, sum(exits) as exits
    from sliced
    group by grouping sets ((slot, key), (key))
  ),
  identified as (
    select slot, key, count(distinct visitor) as visitors
    from sliced, unnest(visitor_ids) visitor
    group by grouping sets ((slot, key), (key))
  )
  select coalesce(a.slot, 0), a.key, (a.anonymous + coalesce(i.visitors, 0))::bigint, a.sessions::bigint,
    a.pageviews::bigint, a.bounces::bigint, a.duration_ms::bigint, a.entrances::bigint, a.exits::bigint
  from sums a
  left join identified i on i.key = a.key and i.slot is not distinct from a.slot
  where p_series or a.slot is null
  order by 1, 4 desc, 2;
end
$$;

-- Visitors seen in the last five minutes, per project the caller can read.
create function paddie.live()
returns table (project_id uuid, visitors bigint)
language sql
stable
set search_path = ''
as $$
  select s.project_id, count(distinct coalesce(s.visitor_id, s.id::text))
  from paddie.sessions s
  where s.last_seen_at > now() - interval '5 minutes'
  group by 1
$$;

-- The last 30 minutes, from raw data.
create function paddie.realtime(p_project uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with recent as (
    select e.id, e.type, e.name, coalesce(e.path, '') as path, e.created_at,
      coalesce(s.country, 'Unknown') as country, coalesce(s.device_type, 'desktop') as device,
      coalesce(s.visitor_id, s.id::text) as visitor
    from paddie.events e
    join paddie.sessions s on s.id = e.session_id
    where e.project_id = p_project and e.created_at > now() - interval '30 minutes'
  )
  select jsonb_build_object(
    'activeNow', (
      select count(distinct coalesce(visitor_id, id::text)) from paddie.sessions
      where project_id = p_project and last_seen_at > now() - interval '5 minutes'),
    'perMinute', (
      select jsonb_agg(jsonb_build_object(
        'at', (extract(epoch from m) * 1000)::bigint,
        'pageviews', (select count(*) from recent r where r.type = 'pageview' and date_trunc('minute', r.created_at) = m)
      ) order by m)
      from generate_series(date_trunc('minute', now()) - interval '29 minutes', date_trunc('minute', now()), interval '1 minute') m),
    'pages', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.views desc, p.path)
      from (select path, count(*) as views, count(distinct visitor) as visitors
            from recent where type = 'pageview' group by path) p), '[]'),
    'events', coalesce((
      select jsonb_agg(to_jsonb(v) order by v.count desc, v.name)
      from (select coalesce(name, type) as name, count(*) as count
            from recent where type not in ('pageview', 'heartbeat', 'pageleave') group by 1) v), '[]'),
    'countries', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.visitors desc, c.name)
      from (select country as name, count(distinct visitor) as visitors from recent group by country) c), '[]'),
    'feed', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.at desc)
      from (select id::text as id, (extract(epoch from created_at) * 1000)::bigint as at, type,
              case when type = 'pageview' then 'Pageview' else coalesce(name, type) end as name, path, country, device
            from recent where type not in ('heartbeat', 'pageleave')
            order by created_at desc limit 40) f), '[]')
  )
$$;

revoke all on function
  paddie_private.mark_dirty(), paddie_private.rebuild_rollups(), paddie_private.refresh(uuid), paddie_private.refresh_all(),
  paddie_private.channel(text, text, text), paddie_private.facts(uuid, timestamptz, timestamptz, text, jsonb, text),
  paddie.report(uuid, timestamptz[], timestamptz, text, boolean, jsonb), paddie.live(), paddie.realtime(uuid)
  from public;
grant execute on function
  paddie_private.refresh(uuid), paddie_private.channel(text, text, text),
  paddie_private.facts(uuid, timestamptz, timestamptz, text, jsonb, text),
  paddie.report(uuid, timestamptz[], timestamptz, text, boolean, jsonb), paddie.live(), paddie.realtime(uuid)
  to authenticated, service_role;

-- Sessions collected before this migration.
insert into paddie.rollup_dirty (project_id, hour)
select distinct s.project_id, date_trunc('hour', s.started_at, p.timezone)
from paddie.sessions s join paddie.projects p on p.id = s.project_id;

-- Keeps the backlog small between visits to the dashboard. Reading a report also refreshes first.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('paddie-rollup', '*/5 * * * *', 'select paddie_private.refresh_all()');
  end if;
end
$$;
