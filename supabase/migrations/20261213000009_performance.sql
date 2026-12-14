-- Phase 6: Core Web Vitals and JavaScript errors. These take a list of projects, because
-- percentiles and error groups of several sites cannot be worked out from figures per site.
-- All run with the caller's rights, so access rules apply.

-- One measurement per page load and metric. A page sends a figure again when it has grown, so the
-- largest one counts.
create function paddie_private.vital_samples(p_projects uuid[], p_from timestamptz, p_to timestamptz, p_filters jsonb)
returns table (name text, value numeric, path text, started_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select e.name, max(least(greatest((e.properties ->> 'value')::numeric, 0), 3600000)), coalesce(e.path, ''), s.started_at
  from unnest(p_projects) p (id)
  cross join lateral paddie_private.matching(p.id, p_from, p_to, p_filters) m
  join paddie.sessions s on s.id = m.id
  join paddie.events e on e.project_id = p.id and e.session_id = s.id
  where e.type = 'vital' and e.name in ('LCP', 'INP', 'CLS', 'FCP', 'TTFB')
    and jsonb_typeof(e.properties -> 'value') = 'number'
  group by e.session_id, e.name, e.path, e.properties ->> 'load', s.started_at
$$;

-- Percentiles are nearest-rank: percentile_disc gives a value that was really measured.
-- p_limits is {"LCP": [good up to, poor above], ...}. series is the p75 of each chart bucket.
create function paddie.vitals(
  p_projects uuid[], p_starts timestamptz[], p_to timestamptz, p_limits jsonb, p_filters jsonb default '{}'
)
returns table (name text, samples bigint, p75 numeric, p95 numeric, good bigint, poor bigint, series numeric[])
language sql
stable
set search_path = ''
as $$
  with found as (
    select v.name, v.value, width_bucket(v.started_at, p_starts) as slot
    from paddie_private.vital_samples(p_projects, p_starts[1], p_to, p_filters) v
  ),
  slots as (
    select f.name, f.slot, percentile_disc(0.75) within group (order by f.value) as p75
    from found f group by 1, 2
  )
  select t.name, count(*),
    percentile_disc(0.75) within group (order by t.value),
    percentile_disc(0.95) within group (order by t.value),
    count(*) filter (where t.value <= (p_limits -> t.name ->> 0)::numeric),
    count(*) filter (where t.value > (p_limits -> t.name ->> 1)::numeric),
    array(
      select s.p75
      from generate_series(1, cardinality(p_starts)) g
      left join slots s on s.name = t.name and s.slot = g
      order by g
    )
  from found t
  group by t.name
  order by t.name
$$;

create function paddie.slow_pages(
  p_projects uuid[], p_from timestamptz, p_to timestamptz, p_vital text, p_filters jsonb default '{}'
)
returns table (path text, samples bigint, p75 numeric, p95 numeric)
language sql
stable
set search_path = ''
as $$
  select v.path, count(*),
    percentile_disc(0.75) within group (order by v.value),
    percentile_disc(0.95) within group (order by v.value)
  from paddie_private.vital_samples(p_projects, p_from, p_to, p_filters) v
  where v.name = p_vital
  group by v.path
  order by 3 desc, v.path
  limit 200
$$;

-- Errors grouped by message and place (file and line), with the sessions that met any of them.
create function paddie.error_groups(
  p_projects uuid[], p_starts timestamptz[], p_to timestamptz, p_filters jsonb default '{}'
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with found as (
    select coalesce(e.name, 'Unknown error') as message,
      coalesce(e.properties ->> 'source', '')
        || case when jsonb_typeof(e.properties -> 'line') = 'number' then ':' || (e.properties ->> 'line') else '' end as source,
      e.properties ->> 'stack' as stack,
      e.session_id, e.created_at, e.id, width_bucket(e.created_at, p_starts) as slot
    from unnest(p_projects) p (id)
    cross join lateral paddie_private.matching(p.id, p_starts[1], p_to, p_filters) m
    join paddie.events e on e.project_id = p.id and e.session_id = m.id
    where e.type = 'error'
  ),
  grouped as (
    select message, source, count(*) as count, count(distinct session_id) as sessions,
      min(created_at) as first_seen, max(created_at) as last_seen,
      (array_agg(stack order by created_at desc, id desc) filter (where stack is not null))[1] as stack
    from found
    group by message, source
    order by 3 desc, 6 desc, 1, 2
    limit 200
  ),
  slots as (
    select message, source, slot, count(*) as n from found group by 1, 2, 3
  )
  select jsonb_build_object(
    'sessions', (select count(distinct session_id) from found),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'message', g.message, 'source', g.source, 'count', g.count, 'sessions', g.sessions, 'stack', g.stack,
        'firstSeen', (extract(epoch from g.first_seen) * 1000)::bigint,
        'lastSeen', (extract(epoch from g.last_seen) * 1000)::bigint,
        'series', (
          select jsonb_agg(coalesce(s.n, 0) order by b)
          from generate_series(1, cardinality(p_starts)) b
          left join slots s on s.message = g.message and s.source = g.source and s.slot = b)
      ) order by g.count desc, g.last_seen desc, g.message, g.source)
      from grouped g), '[]')
  )
$$;

-- As before, but speed measurements are left out of the live view.
create or replace function paddie.realtime(p_project uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with recent as (
    select e.id, e.type,
      case when e.type = 'click' then 'click: ' || coalesce(e.name, 'unknown') else coalesce(e.name, e.type) end as name,
      coalesce(e.path, '') as path, e.created_at,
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
      from (select name, count(*) as count
            from recent where type not in ('pageview', 'heartbeat', 'pageleave', 'scroll', 'vital') group by 1) v), '[]'),
    'countries', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.visitors desc, c.name)
      from (select country as name, count(distinct visitor) as visitors from recent group by country) c), '[]'),
    'feed', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.at desc)
      from (select id::text as id, (extract(epoch from created_at) * 1000)::bigint as at, type,
              case when type = 'pageview' then 'Pageview' else name end as name, path, country, device
            from recent where type not in ('heartbeat', 'pageleave', 'scroll', 'vital')
            order by created_at desc limit 40) f), '[]')
  )
$$;

revoke all on function
  paddie_private.vital_samples(uuid[], timestamptz, timestamptz, jsonb),
  paddie.vitals(uuid[], timestamptz[], timestamptz, jsonb, jsonb),
  paddie.slow_pages(uuid[], timestamptz, timestamptz, text, jsonb),
  paddie.error_groups(uuid[], timestamptz[], timestamptz, jsonb)
  from public;
grant execute on function
  paddie_private.vital_samples(uuid[], timestamptz, timestamptz, jsonb),
  paddie.vitals(uuid[], timestamptz[], timestamptz, jsonb, jsonb),
  paddie.slow_pages(uuid[], timestamptz, timestamptz, text, jsonb),
  paddie.error_groups(uuid[], timestamptz[], timestamptz, jsonb)
  to authenticated, service_role;
