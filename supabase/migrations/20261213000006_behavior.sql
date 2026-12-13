-- Phase 3: what the Behavior section reads. These read raw events, because clicks, positions and
-- paths are not part of the rollups. All run with the caller's rights, so access rules apply.

-- Sessions that started in the range and pass the filters. The same rules as paddie_private.facts.
create function paddie_private.matching(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb)
returns table (id uuid, visitor text)
language sql
stable
set search_path = ''
as $$
  select s.id, coalesce(s.visitor_id, s.id::text)
  from paddie.sessions s
  join paddie.projects p on p.id = s.project_id
  where s.project_id = p_project and s.started_at >= p_from and s.started_at < p_to
    and (p_filters ->> 'country' is null or s.country = p_filters ->> 'country')
    and (p_filters ->> 'device' is null or s.device_type = p_filters ->> 'device')
    and (p_filters ->> 'browser' is null or s.browser = p_filters ->> 'browser')
    and (p_filters ->> 'campaign' is null or s.utm_campaign = p_filters ->> 'campaign')
    and (p_filters ->> 'channel' is null or paddie_private.channel(
      nullif(s.referrer_host, regexp_replace(p.primary_domain, '^www\.', '')), s.utm_source, s.utm_medium
    ) = p_filters ->> 'channel')
    and (p_filters ->> 'path' is null or exists (
      select 1 from paddie.events e
      where e.project_id = p_project and e.session_id = s.id and e.type = 'pageview' and e.path = p_filters ->> 'path'))
    and (p_filters ->> 'event' is null or exists (
      select 1 from paddie.events e
      where e.project_id = p_project and e.session_id = s.id and e.name = p_filters ->> 'event'))
$$;

create function paddie.clicks(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}')
returns table (name text, path text, count bigint, sessions bigint)
language sql
stable
set search_path = ''
as $$
  select coalesce(e.name, 'unknown'), coalesce(e.path, ''), count(*), count(distinct e.session_id)
  from paddie.events e
  join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
  where e.project_id = p_project and e.type = 'click'
  group by 1, 2
  order by 3 desc, 1, 2
  limit 500
$$;

-- x is in thousandths of the page width, y in pixels from the top of the page.
create function paddie.click_map(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_path text, p_filters jsonb default '{}'
)
returns table (x integer, y integer, page_height integer, name text)
language sql
stable
set search_path = ''
as $$
  -- Positions come from the visitor's browser, so anything but a sensible number is left out.
  select
    least(greatest((e.properties ->> 'x')::numeric, 0), 1000)::integer,
    least(greatest((e.properties ->> 'y')::numeric, 0), 100000)::integer,
    case when jsonb_typeof(e.properties -> 'h') = 'number'
      then least(greatest((e.properties ->> 'h')::numeric, 0), 100000)::integer end,
    coalesce(e.name, 'unknown')
  from paddie.events e
  join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
  where e.project_id = p_project and e.type = 'click' and e.path = p_path
    and jsonb_typeof(e.properties -> 'x') = 'number' and jsonb_typeof(e.properties -> 'y') = 'number'
  order by e.created_at desc, e.id desc
  limit 1000
$$;

-- For each depth, how many page views got at least that far.
create function paddie.scroll_depth(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}', p_path text default null
)
returns table (depth integer, reached bigint, views bigint)
language sql
stable
set search_path = ''
as $$
  -- Each page view starts a visit; the scroll events after it belong to it.
  with marked as (
    select e.session_id, e.type, e.path, e.properties,
      count(*) filter (where e.type = 'pageview') over (partition by e.session_id order by e.created_at, e.id) as visit
    from paddie.events e
    join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
    where e.project_id = p_project and e.type in ('pageview', 'scroll')
  ),
  visits as (
    select max(path) filter (where type = 'pageview') as path,
      max(case when type = 'scroll' and jsonb_typeof(properties -> 'depth') = 'number'
        then (properties ->> 'depth')::numeric end) as seen
    from marked
    where visit > 0
    group by session_id, visit
  )
  select d.depth, count(*) filter (where v.seen >= d.depth), count(v.path)
  from (values (25), (50), (75), (100)) d (depth)
  left join visits v on p_path is null or v.path = p_path
  group by d.depth
  order by d.depth
$$;

-- Outbound links, downloads, or site searches: what was used, and from which page.
create function paddie.links(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_kind text, p_filters jsonb default '{}'
)
returns table (name text, path text, count bigint, sessions bigint)
language sql
stable
set search_path = ''
as $$
  select
    case when p_kind = 'search'
      then lower(trim(coalesce(e.properties ->> 'term', e.properties ->> 'query')))
      else e.properties ->> 'url' end as name,
    case when p_kind = 'search' then '' else coalesce(e.path, '') end,
    count(*), count(distinct e.session_id)
  from paddie.events e
  join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
  where e.project_id = p_project
    and case p_kind
      -- A site sends its searches with paddie.track("search", { term }).
      when 'search' then e.type = 'custom' and e.name = 'search'
      when 'outbound' then e.type = 'outbound'
      when 'download' then e.type = 'download'
      else false
    end
  group by 1, 2
  having case when p_kind = 'search'
    then max(coalesce(e.properties ->> 'term', e.properties ->> 'query')) is not null
    else max(e.properties ->> 'url') is not null end
  order by 3 desc, 1, 2
  limit 500
$$;

-- The pages seen just before and just after one page.
create function paddie.path_graph(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_path text, p_filters jsonb default '{}'
)
returns table (side text, path text, count bigint)
language sql
stable
set search_path = ''
as $$
  with views as (
    select e.path,
      lag(e.path) over w as before,
      lead(e.path) over w as after
    from paddie.events e
    join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
    where e.project_id = p_project and e.type = 'pageview'
    window w as (partition by e.session_id order by e.created_at, e.id)
  )
  select s.side, s.path, count(*)
  from views v
  cross join lateral (values ('before', coalesce(v.before, 'Entrance')), ('after', coalesce(v.after, 'Exit'))) s (side, path)
  where v.path = p_path
  group by 1, 2
  order by 1, 3 desc, 2
$$;

-- Events other than page views, with a count for each of the chart's buckets.
create function paddie.event_rows(
  p_project uuid, p_starts timestamptz[], p_to timestamptz, p_filters jsonb default '{}'
)
returns table (name text, kind text, count bigint, users bigint, series bigint[])
language sql
stable
set search_path = ''
as $$
  with found as (
    -- Clicks and links are each one kind of event; the site's own events go by name.
    select case when e.type in ('click', 'outbound', 'download', 'error') then e.type else coalesce(e.name, e.type) end as name,
      e.type as kind, m.visitor, width_bucket(e.created_at, p_starts) as slot
    from paddie.events e
    join paddie_private.matching(p_project, p_starts[1], p_to, p_filters) m on m.id = e.session_id
    where e.project_id = p_project and e.type in ('click', 'outbound', 'download', 'custom', 'form_submit', 'error')
  ),
  totals as (
    select name, kind, count(*) as count, count(distinct visitor) as users from found group by 1, 2
    order by 3 desc, 1 limit 200
  ),
  slots as (
    select name, kind, slot, count(*) as count from found group by 1, 2, 3
  )
  select t.name, t.kind, t.count, t.users,
    array(
      select coalesce(s.count, 0)
      from generate_series(1, cardinality(p_starts)) g
      left join slots s on s.name = t.name and s.kind = t.kind and s.slot = g
      order by g
    )
  from totals t
  order by t.count desc, t.name
$$;

-- As before, but clicks are named as clicks and scrolling is left out of the live feed.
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
            from recent where type not in ('pageview', 'heartbeat', 'pageleave', 'scroll') group by 1) v), '[]'),
    'countries', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.visitors desc, c.name)
      from (select country as name, count(distinct visitor) as visitors from recent group by country) c), '[]'),
    'feed', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.at desc)
      from (select id::text as id, (extract(epoch from created_at) * 1000)::bigint as at, type,
              case when type = 'pageview' then 'Pageview' else name end as name, path, country, device
            from recent where type not in ('heartbeat', 'pageleave', 'scroll')
            order by created_at desc limit 40) f), '[]')
  )
$$;

revoke all on function
  paddie_private.matching(uuid, timestamptz, timestamptz, jsonb),
  paddie.clicks(uuid, timestamptz, timestamptz, jsonb),
  paddie.click_map(uuid, timestamptz, timestamptz, text, jsonb),
  paddie.scroll_depth(uuid, timestamptz, timestamptz, jsonb, text),
  paddie.links(uuid, timestamptz, timestamptz, text, jsonb),
  paddie.path_graph(uuid, timestamptz, timestamptz, text, jsonb),
  paddie.event_rows(uuid, timestamptz[], timestamptz, jsonb)
  from public;
grant execute on function
  paddie_private.matching(uuid, timestamptz, timestamptz, jsonb),
  paddie.clicks(uuid, timestamptz, timestamptz, jsonb),
  paddie.click_map(uuid, timestamptz, timestamptz, text, jsonb),
  paddie.scroll_depth(uuid, timestamptz, timestamptz, jsonb, text),
  paddie.links(uuid, timestamptz, timestamptz, text, jsonb),
  paddie.path_graph(uuid, timestamptz, timestamptz, text, jsonb),
  paddie.event_rows(uuid, timestamptz[], timestamptz, jsonb)
  to authenticated, service_role;
