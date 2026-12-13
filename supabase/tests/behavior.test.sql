-- The Phase 3 counts, for a known test page: clicks, positions, scroll depth, links, paths and events.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(14);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'behavior-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'behavior-b@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain) values
  ('e0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Page', 'page', 'page.test');

create temporary table t as select date_trunc('day', now() - interval '2 days', 'UTC') + interval '9 hours' as d;
grant select on t to authenticated;

insert into paddie.sessions (id, project_id, session_key, started_at, last_seen_at, country, device_type)
select v.id::uuid, 'e0000000-0000-0000-0000-00000000000a', v.key, t.d, t.d, v.country, v.device
from t, (values
  ('f0000000-0000-0000-0000-000000000001', 's1', 'Nigeria', 'desktop'),
  ('f0000000-0000-0000-0000-000000000002', 's2', 'Ghana', 'mobile')
) v (id, key, country, device);

insert into paddie.events (project_id, session_id, type, name, path, properties, created_at)
select 'e0000000-0000-0000-0000-00000000000a', s.id, v.type, v.name, v.path, v.props::jsonb, s.started_at + v.after * interval '1 second'
from paddie.sessions s
join (values
  ('s1', 'pageview', null, '/', '{}', 0),
  ('s1', 'scroll', null, '/', '{"depth": 50}', 1),
  ('s1', 'click', 'signup-button', '/', '{"x": 156, "y": 120, "h": 4000}', 2),
  ('s1', 'click', 'Buy now', '/', '{"x": 100, "y": 200, "h": 4000}', 3),
  -- A position that is not a number is ignored, and must not break the query.
  ('s1', 'click', 'Buy now', '/', '{"x": "left", "y": 5}', 4),
  ('s1', 'outbound', 'outbound', '/', '{"url": "https://other.test/"}', 5),
  ('s1', 'pageview', null, '/pricing', '{}', 6),
  ('s1', 'scroll', null, '/pricing', '{"depth": 100}', 7),
  ('s1', 'custom', 'search', '/pricing', '{"term": " Refunds "}', 8),
  ('s2', 'pageview', null, '/', '{}', 0),
  ('s2', 'click', 'signup-button', '/', '{"x": 500, "y": 130, "h": 6000}', 2),
  ('s2', 'download', 'download', '/', '{"url": "https://page.test/guide.pdf"}', 3),
  ('s2', 'custom', 'search', '/', '{"query": "refunds"}', 4)
) v (key, type, name, path, props, after) on v.key = s.session_key
where s.project_id = 'e0000000-0000-0000-0000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';

create temporary view r as select 'e0000000-0000-0000-0000-00000000000a'::uuid as p, t.d - interval '1 hour' as f, t.d + interval '1 hour' as u from t;

select results_eq(
  $q$ select c.name, c.count, c.sessions from r, lateral paddie.clicks(r.p, r.f, r.u) c $q$,
  $q$ values ('Buy now', 2::bigint, 1::bigint), ('signup-button', 2::bigint, 2::bigint) $q$,
  'tagged and untagged clicks are counted by element');
select results_eq(
  $q$ select c.x, c.y, c.page_height, c.name from r, lateral paddie.click_map(r.p, r.f, r.u, '/') c order by c.y $q$,
  $q$ values (156, 120, 4000, 'signup-button'), (500, 130, 6000, 'signup-button'), (100, 200, 4000, 'Buy now') $q$,
  'the heatmap has the clicks where they happened');
select results_eq(
  $q$ select c.name from r, lateral paddie.click_map(r.p, r.f, r.u, '/', '{"device": "mobile"}') c $q$,
  $q$ values ('signup-button') $q$, 'the heatmap follows the device filter');
select is_empty($q$ select c.* from r, lateral paddie.click_map(r.p, r.f, r.u, '/pricing') c $q$, 'another page has no clicks');

select results_eq(
  $q$ select s.depth, s.reached, s.views from r, lateral paddie.scroll_depth(r.p, r.f, r.u) s $q$,
  $q$ values (25, 2::bigint, 3::bigint), (50, 2::bigint, 3::bigint), (75, 1::bigint, 3::bigint), (100, 1::bigint, 3::bigint) $q$,
  'scroll depth over every page view');
select results_eq(
  $q$ select s.reached, s.views from r, lateral paddie.scroll_depth(r.p, r.f, r.u, '{}', '/') s where s.depth = 50 $q$,
  $q$ values (1::bigint, 2::bigint) $q$, 'scroll depth of one page');

select results_eq(
  $q$ select l.name, l.path, l.count from r, lateral paddie.links(r.p, r.f, r.u, 'outbound') l $q$,
  $q$ values ('https://other.test/', '/', 1::bigint) $q$, 'outbound links');
select results_eq(
  $q$ select l.name, l.count, l.sessions from r, lateral paddie.links(r.p, r.f, r.u, 'search') l $q$,
  $q$ values ('refunds', 2::bigint, 2::bigint) $q$, 'site searches, whatever their spacing and case');

select results_eq(
  $q$ select g.side, g.path, g.count from r, lateral paddie.path_graph(r.p, r.f, r.u, '/') g order by g.side, g.path collate "C" $q$,
  $q$ values ('after', '/pricing', 1::bigint), ('after', 'Exit', 1::bigint), ('before', 'Entrance', 2::bigint) $q$,
  'where visitors came from and went next');

select results_eq(
  $q$ select e.name, e.count, e.users, e.series from r, lateral paddie.event_rows(r.p, array[r.f, r.f + interval '1 hour'], r.u) e $q$,
  $q$ values ('click', 4::bigint, 2::bigint, array[0, 4]::bigint[]), ('search', 2::bigint, 2::bigint, array[0, 2]::bigint[]),
             ('download', 1::bigint, 1::bigint, array[0, 1]::bigint[]), ('outbound', 1::bigint, 1::bigint, array[0, 1]::bigint[]) $q$,
  'events with their trend');

-- The behavior queries and the rollups must filter alike.
select results_eq(
  $q$ select (select count(*) from paddie_private.matching(r.p, r.f, r.u, v.f::jsonb))
      from r, (values ('{"country": "Ghana"}'), ('{"device": "desktop"}'), ('{"path": "/pricing"}'), ('{"event": "signup-button"}'), ('{"channel": "Direct"}')) v (f) $q$,
  $q$ select coalesce((select f.sessions::bigint from paddie_private.facts(r.p, r.f, r.u, 'hour', v.f::jsonb, 'total') f), 0)
      from r, (values ('{"country": "Ghana"}'), ('{"device": "desktop"}'), ('{"path": "/pricing"}'), ('{"event": "signup-button"}'), ('{"channel": "Direct"}')) v (f) $q$,
  'filters pick the same sessions as the headline figures');

select is(
  (select paddie.realtime('e0000000-0000-0000-0000-00000000000a') ->> 'activeNow'), '0', 'the live view still works');

set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is_empty($q$ select c.* from r, lateral paddie.clicks(r.p, r.f, r.u) c $q$, 'another account sees no clicks');
select is_empty($q$ select c.* from r, lateral paddie.click_map(r.p, r.f, r.u, '/') c $q$, 'another account sees no heatmap');

select * from finish();
rollback;
