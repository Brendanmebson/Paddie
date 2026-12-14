-- Phase 4: goals, funnels, form submissions and saved segments. The counts read raw events and run
-- with the caller's rights, so access rules apply.
--
-- What completes a goal or a funnel step: kind 'url' is a page view of exactly that path, and kind
-- 'event' is anything else with that name, unless it says it failed (ok: false).

create table paddie.segments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  filters jsonb not null default '{}' check (jsonb_typeof(filters) = 'object')
);
create index on paddie.segments (project_id);

alter table paddie.segments enable row level security;
revoke all on table paddie.segments from anon, authenticated;
grant all on table paddie.segments to service_role;
grant select, insert, update, delete on paddie.segments to authenticated;

create policy "members read" on paddie.segments for select to authenticated
  using (project_id in (select paddie_private.project_ids()));
create policy "editors insert" on paddie.segments for insert to authenticated
  with check (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));
create policy "editors update" on paddie.segments for update to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])))
  with check (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));
create policy "editors delete" on paddie.segments for delete to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));

-- One row for each goal that was completed, and one without a goal. Each column is a list: first the
-- whole range, then one figure for each of the chart's buckets, by when the session started.
-- A goal's row counts the sessions that completed it. The row without a goal counts the sessions
-- that completed any goal, and all sessions, for the conversion rate.
create function paddie.goal_rows(
  p_project uuid, p_starts timestamptz[], p_to timestamptz, p_filters jsonb default '{}'
)
returns table (goal_id uuid, conversions bigint[], value numeric[], sessions bigint[])
language sql
stable
set search_path = ''
as $$
  with found as (
    select s.id, width_bucket(s.started_at, p_starts) as slot
    from paddie_private.matching(p_project, p_starts[1], p_to, p_filters) m
    join paddie.sessions s on s.id = m.id
  ),
  -- One line for each session and goal. The value the events carry wins over the goal's own.
  hits as (
    select g.id as goal, f.id as session, f.slot,
      coalesce(
        nullif(sum(case when jsonb_typeof(e.properties -> 'value') = 'number'
          then least(greatest((e.properties ->> 'value')::numeric, -1000000000000), 1000000000000) end), 0),
        max(g.value), 0) as worth
    from found f
    join paddie.events e on e.project_id = p_project and e.session_id = f.id
    join paddie.goals g on g.project_id = p_project and (
      (g.kind = 'url' and e.type = 'pageview' and e.path = g.match)
      or (g.kind = 'event' and e.type <> 'pageview' and e.name = g.match
          and e.properties ->> 'ok' is distinct from 'false'))
    group by g.id, f.id, f.slot
  ),
  buckets as (
    select generate_series(0, cardinality(p_starts)) as slot
  ),
  per_goal as (
    select h.goal, coalesce(h.slot, 0) as slot, count(*) as n, sum(h.worth) as worth
    from hits h
    group by grouping sets ((h.goal, h.slot), (h.goal))
  ),
  overall as (
    select coalesce(f.slot, 0) as slot, count(c.session) as n, count(*) as sessions
    from found f
    left join (select distinct session from hits) c on c.session = f.id
    group by grouping sets ((f.slot), ())
  )
  select k.goal, array_agg(coalesce(p.n, 0) order by b.slot), array_agg(coalesce(p.worth, 0) order by b.slot),
    null::bigint[]
  from (select distinct goal from per_goal) k
  cross join buckets b
  left join per_goal p on p.goal = k.goal and p.slot = b.slot
  group by k.goal
  union all
  select null::uuid, array_agg(coalesce(o.n, 0) order by b.slot), array_agg(0::numeric),
    array_agg(coalesce(o.sessions, 0) order by b.slot)
  from buckets b
  left join overall o on o.slot = b.slot
$$;

-- For each step, how many sessions reached it: every step before it first, in order, then this one.
-- p_steps is [{"kind": "url" | "event", "match": "..."}]. One event cannot count for two steps.
create function paddie.funnel(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_steps jsonb, p_filters jsonb default '{}'
)
returns table (step integer, sessions bigint)
language sql
stable
set search_path = ''
as $$
  with recursive steps as (
    select a.n::integer as n, a.step ->> 'kind' as kind, a.step ->> 'match' as match
    from jsonb_array_elements(p_steps) with ordinality a (step, n)
    where a.n <= 10
  ),
  walk (session, n, at, event) as (
    (
      select distinct on (e.session_id) e.session_id, 1, e.created_at, e.id
      from paddie.events e
      join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
      join steps s on s.n = 1 and (
        (s.kind = 'url' and e.type = 'pageview' and e.path = s.match)
        or (s.kind = 'event' and e.type <> 'pageview' and e.name = s.match
            and e.properties ->> 'ok' is distinct from 'false'))
      where e.project_id = p_project
      order by e.session_id, e.created_at, e.id
    )
    union all
    select w.session, s.n, next.created_at, next.id
    from walk w
    join steps s on s.n = w.n + 1
    cross join lateral (
      select e.created_at, e.id
      from paddie.events e
      where e.project_id = p_project and e.session_id = w.session
        and (e.created_at, e.id) > (w.at, w.event)
        and (
          (s.kind = 'url' and e.type = 'pageview' and e.path = s.match)
          or (s.kind = 'event' and e.type <> 'pageview' and e.name = s.match
              and e.properties ->> 'ok' is distinct from 'false'))
      order by e.created_at, e.id
      limit 1
    ) next
  )
  select s.n, count(w.session)
  from steps s
  left join walk w on w.n = s.n
  group by s.n
  order by s.n
$$;

create function paddie.forms(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}')
returns table (form text, success bigint, failure bigint)
language sql
stable
set search_path = ''
as $$
  select coalesce(e.name, 'form'),
    count(*) filter (where e.properties ->> 'ok' is distinct from 'false'),
    count(*) filter (where e.properties ->> 'ok' = 'false')
  from paddie.events e
  join paddie_private.matching(p_project, p_from, p_to, p_filters) m on m.id = e.session_id
  where e.project_id = p_project and e.type = 'form_submit'
  group by 1
  order by count(*) desc, 1
  limit 200
$$;

revoke all on function
  paddie.goal_rows(uuid, timestamptz[], timestamptz, jsonb),
  paddie.funnel(uuid, timestamptz, timestamptz, jsonb, jsonb),
  paddie.forms(uuid, timestamptz, timestamptz, jsonb)
  from public;
grant execute on function
  paddie.goal_rows(uuid, timestamptz[], timestamptz, jsonb),
  paddie.funnel(uuid, timestamptz, timestamptz, jsonb, jsonb),
  paddie.forms(uuid, timestamptz, timestamptz, jsonb)
  to authenticated, service_role;
