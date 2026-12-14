-- Phase 6: Web Vitals percentiles for a known sample, and errors grouped by message and place.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(11);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'performance-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'performance-b@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain) values
  ('e0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Speed', 'speed', 'speed.test');

create temporary table t as select date_trunc('day', now() - interval '3 days', 'UTC') as d;
grant select on t to authenticated;

-- Eight visits, the last two on the second day.
insert into paddie.sessions (project_id, session_key, started_at, last_seen_at, device_type)
select 'e0000000-0000-0000-0000-00000000000a', 's' || n, t.d + at, t.d + at, case when n <= 2 then 'mobile' else 'desktop' end
from t, (select n, case when n <= 6 then interval '9 hours' else interval '33 hours' end as at from generate_series(1, 8) n) v;

-- LCP is 1000, 1500, 2000 ... 4500 ms. By nearest rank p75 is the 6th (3500) and p95 the 8th (4500).
-- Four are good (2500 or less), one is poor (over 4000).
insert into paddie.events (project_id, session_id, type, name, path, properties, created_at)
select s.project_id, s.id, 'vital', 'LCP', case when n <= 4 then '/' else '/slow' end,
  jsonb_build_object('value', 500 + 500 * n, 'load', 'x'), s.started_at
from paddie.sessions s, lateral (select substr(s.session_key, 2)::integer as n) k
where s.project_id = 'e0000000-0000-0000-0000-00000000000a';

-- CLS is 0, 0.05, 0.1 and 0.3. The second page sent 0.02 first, and then what it grew to.
insert into paddie.events (project_id, session_id, type, name, path, properties, created_at)
select s.project_id, s.id, 'vital', 'CLS', '/', jsonb_build_object('value', v.value, 'load', 'x'), s.started_at + v.after * interval '1 second'
from paddie.sessions s
join (values ('s1', 0, 0), ('s2', 0.02, 0), ('s2', 0.05, 5), ('s3', 0.1, 0), ('s4', 0.3, 0)) v (key, value, after) on v.key = s.session_key
where s.project_id = 'e0000000-0000-0000-0000-00000000000a';

-- A measurement that is not a number is ignored.
insert into paddie.events (project_id, session_id, type, name, path, properties)
select s.project_id, s.id, 'vital', 'INP', '/', '{"value": "slow"}'
from paddie.sessions s where s.project_id = 'e0000000-0000-0000-0000-00000000000a' and s.session_key = 's1';

-- "boom" at app.js line 10: three times in two sessions. The same words on line 20, and other words
-- on line 10, are separate errors.
insert into paddie.events (project_id, session_id, type, name, path, properties, created_at)
select s.project_id, s.id, 'error', v.message, '/', jsonb_build_object('source', '/app.js', 'line', v.line, 'stack', v.stack), s.started_at + v.after * interval '1 second'
from paddie.sessions s
join (values
  ('s1', 'Uncaught Error: boom', 10, 'first', 1), ('s1', 'Uncaught Error: boom', 10, 'second', 2),
  ('s7', 'Uncaught Error: boom', 10, 'newest', 1),
  ('s2', 'Uncaught Error: boom', 20, 'other', 1),
  ('s2', 'Uncaught TypeError: nothing', 10, 'other', 2)
) v (key, message, line, stack, after) on v.key = s.session_key
where s.project_id = 'e0000000-0000-0000-0000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';

create temporary view r as select
  array['e0000000-0000-0000-0000-00000000000a'::uuid] as p, t.d as f, t.d + interval '2 days' as u,
  array[t.d, t.d + interval '1 day'] as starts,
  '{"LCP": [2500, 4000], "CLS": [0.1, 0.25], "INP": [200, 500]}'::jsonb as limits
from t;

select results_eq(
  $q$ select v.samples, v.p75, v.p95, v.good, v.poor from r, lateral paddie.vitals(r.p, r.starts, r.u, r.limits) v where v.name = 'LCP' $q$,
  $q$ values (8::bigint, 3500::numeric, 4500::numeric, 4::bigint, 1::bigint) $q$,
  'LCP percentiles and ratings match the known sample');
select results_eq(
  $q$ select v.samples, v.p75, v.p95, v.good, v.poor from r, lateral paddie.vitals(r.p, r.starts, r.u, r.limits) v where v.name = 'CLS' $q$,
  $q$ values (4::bigint, 0.1::numeric, 0.3::numeric, 3::bigint, 1::bigint) $q$,
  'a figure sent twice counts once, at its largest');
select results_eq(
  $q$ select v.name from r, lateral paddie.vitals(r.p, r.starts, r.u, r.limits) v $q$,
  $q$ values ('CLS'), ('LCP') $q$, 'a value that is not a number is left out');
select results_eq(
  $q$ select v.series from r, lateral paddie.vitals(r.p, r.starts, r.u, r.limits) v where v.name = 'LCP' $q$,
  $q$ values ('{3000,4500}'::numeric[]) $q$, 'p75 by day');
select results_eq(
  $q$ select v.p75 from r, lateral paddie.vitals(r.p, r.starts, r.u, r.limits, '{"device": "mobile"}') v where v.name = 'LCP' $q$,
  $q$ values (1500::numeric) $q$, 'percentiles follow the filters');
select results_eq(
  $q$ select s.path, s.samples, s.p75, s.p95 from r, lateral paddie.slow_pages(r.p, r.f, r.u, 'LCP') s $q$,
  $q$ values ('/slow', 4::bigint, 4000::numeric, 4500::numeric), ('/', 4::bigint, 2000::numeric, 2500::numeric) $q$,
  'slowest pages first');

select is(
  (select jsonb_agg(jsonb_build_array(g -> 'message', g -> 'source', g -> 'count', g -> 'sessions'))
   from r, lateral jsonb_array_elements(paddie.error_groups(r.p, r.starts, r.u) -> 'groups') g),
  '[["Uncaught Error: boom", "/app.js:10", 3, 2], ["Uncaught TypeError: nothing", "/app.js:10", 1, 1], ["Uncaught Error: boom", "/app.js:20", 1, 1]]'::jsonb,
  'errors are grouped by message and place');
select is(
  (select jsonb_build_array(g -> 'series', g -> 'stack') from r, lateral jsonb_array_elements(paddie.error_groups(r.p, r.starts, r.u) -> 'groups') g
   where g ->> 'source' = '/app.js:10' and (g ->> 'count') = '3'),
  '[[2, 1], "newest"]'::jsonb, 'a group has its count by day and its latest stack');
select is(
  (select paddie.error_groups(r.p, r.starts, r.u) ->> 'sessions' from r), '3', 'a session with two errors is one affected session');

-- Another account.
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is_empty($q$ select v.* from r, lateral paddie.vitals(r.p, r.starts, r.u, r.limits) v $q$, 'another account sees no measurements');
select is(
  (select paddie.error_groups(r.p, r.starts, r.u) from r), '{"sessions": 0, "groups": []}'::jsonb, 'another account sees no errors');

select * from finish();
rollback;
