-- Phase 5: new and returning visitors, engagement, retention and session journeys. These read
-- sessions directly and run with the caller's rights, so access rules apply.
--
-- A visitor is recognised across sessions only when the site asks for it, with
-- data-returning-users="true" or paddie.identify(). Otherwise every session is a new visitor.
-- A session is new when it is that visitor's first ever in the project.

create index on paddie.sessions (project_id, visitor_id) where visitor_id is not null;

-- paddie.identify(id) joins this session to the site's own, non-personal, id for the visitor.
-- security definer: it is fired by the ingest write, and users cannot write events at all.
create function paddie_private.identify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  given text := new.properties ->> 'id';
begin
  -- An email, phone or card number is removed before it gets here. Joining everyone who sent one
  -- would make them a single visitor, so those are ignored.
  if jsonb_typeof(new.properties -> 'id') = 'string' and char_length(given) between 1 and 60
     and given !~ '\[(email|phone|card)\]' then
    update paddie.sessions set visitor_id = 'id:' || given
    where id = new.session_id and visitor_id is distinct from 'id:' || given;
  end if;
  return null;
end
$$;

create trigger identify after insert on paddie.events
for each row when (new.type = 'identify') execute function paddie_private.identify();

-- The sessions in a range, each with when its visitor was first ever seen.
create function paddie_private.visits(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb)
returns table (id uuid, visitor text, identified boolean, started_at timestamptz, duration_ms integer, first_at timestamptz)
language sql
stable
set search_path = ''
as $$
  with found as (
    select s.id, m.visitor, s.visitor_id, s.started_at, s.duration_ms
    from paddie_private.matching(p_project, p_from, p_to, p_filters) m
    join paddie.sessions s on s.id = m.id
  ),
  ever as (
    select s.visitor_id, min(s.started_at) as first_at
    from (select distinct visitor_id from found where visitor_id is not null) v
    join paddie.sessions s on s.project_id = p_project and s.visitor_id = v.visitor_id
    group by s.visitor_id
  )
  select f.id, f.visitor, f.visitor_id is not null, f.started_at, f.duration_ms, coalesce(e.first_at, f.started_at)
  from found f
  left join ever e on e.visitor_id = f.visitor_id
$$;

-- New visitors: the whole range first, then one figure for each of the chart's buckets.
create function paddie.new_visitors(
  p_project uuid, p_starts timestamptz[], p_to timestamptz, p_filters jsonb default '{}'
)
returns bigint[]
language sql
stable
set search_path = ''
as $$
  with new as (
    select distinct v.visitor, width_bucket(v.first_at, p_starts) as slot
    from paddie_private.visits(p_project, p_starts[1], p_to, p_filters) v
    where v.started_at = v.first_at
  )
  select array_agg((select count(*) from new where b.slot = 0 or new.slot = b.slot) order by b.slot)
  from generate_series(0, cardinality(p_starts)) b (slot)
$$;

create function paddie.audience(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}')
returns jsonb
language sql
stable
set search_path = ''
as $$
  with v as (
    select * from paddie_private.visits(p_project, p_from, p_to, p_filters)
  ),
  people as (
    select visitor, count(*) as sessions, bool_or(started_at > first_at) as came_back
    from v group by visitor
  )
  select jsonb_build_object(
    -- Whether this project has ever recognised a visitor, whatever the range.
    'identified', exists (select 1 from paddie.sessions where project_id = p_project and visitor_id is not null),
    -- Under 10s, 10 to 30s, 30s to 1m, 1 to 3m, 3 to 10m, 10m or more.
    'durations', (
      select jsonb_agg((select count(*) from v where width_bucket(v.duration_ms, '{0,10000,30000,60000,180000,600000}'::integer[]) = b) order by b)
      from generate_series(1, 6) b),
    -- 1, 2, 3, 4 to 5, 6 or more sessions.
    'frequency', (
      select jsonb_agg((select count(*) from people where width_bucket(people.sessions::integer, '{1,2,3,4,6}'::integer[]) = b) order by b)
      from generate_series(1, 5) b),
    'firstTime', (select count(*) from people where not came_back),
    'returning', (select count(*) from people where came_back)
  )
$$;

-- p_weeks holds the start of each week in the project's time zone, and p_to is now.
-- Only recognised visitors are counted: anyone else cannot be seen to return.
--   sizes:    visitors first ever seen in each week.
--   returned: for each of those cohorts, how many came in its first week, the next, and so on.
--   days:     for day 1, 7 and 30: [came back that day, first seen long enough ago to have done so].
--             A day is 24 hours counted from the first visit.
create function paddie.retention(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_weeks timestamptz[], p_filters jsonb default '{}'
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with v as (
    select * from paddie_private.visits(p_project, p_from, p_to, p_filters) where identified
  ),
  members as (
    select distinct visitor, first_at, width_bucket(first_at, p_weeks) as cohort
    from v where started_at = first_at
  ),
  active as (
    select distinct visitor, width_bucket(started_at, p_weeks) as week from v
  ),
  grid as (
    select m.cohort, a.week - m.cohort as after, count(*) as n
    from members m join active a on a.visitor = m.visitor
    group by 1, 2
  ),
  days as (
    select d.day,
      count(*) filter (where p_to - m.first_at >= make_interval(hours => 24 * (d.day + 1))) as eligible,
      count(*) filter (where p_to - m.first_at >= make_interval(hours => 24 * (d.day + 1)) and exists (
        select 1 from v
        where v.visitor = m.visitor
          and floor(extract(epoch from v.started_at - m.first_at) / 86400) = d.day)) as back
    from (values (1), (7), (30)) d (day)
    left join members m on true
    group by d.day
  )
  select jsonb_build_object(
    'identified', exists (select 1 from paddie.sessions where project_id = p_project and visitor_id is not null),
    'sizes', (
      select jsonb_agg((select count(*) from members where cohort = c) order by c)
      from generate_series(1, cardinality(p_weeks)) c),
    'returned', (
      select jsonb_agg((
        select jsonb_agg(coalesce(g.n, 0) order by o)
        from generate_series(0, cardinality(p_weeks) - c) o
        left join grid g on g.cohort = c and g.after = o
      ) order by c)
      from generate_series(1, cardinality(p_weeks)) c),
    'days', (select jsonb_agg(jsonb_build_array(back, eligible) order by day) from days)
  )
$$;

-- The newest sessions with more than one page view, page by page. Visitors appear as a short hash,
-- so that no id from the browser or the site is shown.
create function paddie.journeys(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}')
returns jsonb
language sql
stable
set search_path = ''
as $$
  with chosen as (
    select s.id, v.visitor, v.started_at, v.first_at, s.duration_ms, s.country, s.device_type,
      paddie_private.channel(
        nullif(s.referrer_host, regexp_replace(p.primary_domain, '^www\.', '')), s.utm_source, s.utm_medium
      ) as channel
    from paddie_private.visits(p_project, p_from, p_to, p_filters) v
    join paddie.sessions s on s.id = v.id
    join paddie.projects p on p.id = s.project_id
    where (select count(*) from paddie.events e
           where e.project_id = p_project and e.session_id = v.id and e.type = 'pageview') > 1
    order by v.started_at desc, v.id
    limit 60
  ),
  marked as (
    select e.session_id, e.type, e.path, e.properties, e.created_at,
      count(*) filter (where e.type = 'pageview') over (partition by e.session_id order by e.created_at, e.id) as visit
    from paddie.events e
    join chosen c on c.id = e.session_id
    where e.project_id = p_project and e.type in ('pageview', 'heartbeat', 'pageleave')
  ),
  pages as (
    select session_id, visit,
      max(path) filter (where type = 'pageview') as path,
      min(created_at) as at,
      coalesce(max(case when type <> 'pageview' and jsonb_typeof(properties -> 'ms') = 'number'
        then least(greatest((properties ->> 'ms')::numeric, 0), 86400000) end), 0) as ms
    from marked
    where visit > 0
    group by session_id, visit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'visitorId', 'v-' || left(md5(c.visitor), 8),
    'isNew', c.started_at = c.first_at,
    'start', (extract(epoch from c.started_at) * 1000)::bigint,
    'duration', c.duration_ms / 1000.0,
    'country', coalesce(c.country, 'Unknown'),
    'device', coalesce(c.device_type, 'desktop'),
    'channel', c.channel,
    'pages', (
      select jsonb_agg(jsonb_build_object(
        'path', g.path, 'at', (extract(epoch from g.at) * 1000)::bigint, 'seconds', g.ms / 1000.0) order by g.visit)
      from pages g where g.session_id = c.id),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', x.type, 'name', coalesce(x.name, x.type), 'at', (extract(epoch from x.created_at) * 1000)::bigint)
        order by x.created_at, x.id)
      from (
        select * from paddie.events e
        where e.project_id = p_project and e.session_id = c.id
          and e.type in ('click', 'outbound', 'download', 'custom', 'form_submit', 'error')
        order by e.created_at, e.id
        limit 100
      ) x), '[]')
  ) order by c.started_at desc, c.id), '[]')
  from chosen c
$$;

revoke all on function
  paddie_private.identify(),
  paddie_private.visits(uuid, timestamptz, timestamptz, jsonb),
  paddie.new_visitors(uuid, timestamptz[], timestamptz, jsonb),
  paddie.audience(uuid, timestamptz, timestamptz, jsonb),
  paddie.retention(uuid, timestamptz, timestamptz, timestamptz[], jsonb),
  paddie.journeys(uuid, timestamptz, timestamptz, jsonb)
  from public;
grant execute on function
  paddie_private.visits(uuid, timestamptz, timestamptz, jsonb),
  paddie.new_visitors(uuid, timestamptz[], timestamptz, jsonb),
  paddie.audience(uuid, timestamptz, timestamptz, jsonb),
  paddie.retention(uuid, timestamptz, timestamptz, timestamptz[], jsonb),
  paddie.journeys(uuid, timestamptz, timestamptz, jsonb)
  to authenticated, service_role;
