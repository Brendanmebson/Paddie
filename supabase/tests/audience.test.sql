-- Phase 5: the retention grid, worked out by hand below, and the other audience figures.
--
-- Eight weeks from Monday 5 January 2026, all in UTC. "Now" is Monday 2 March.
--
-- visitor  first seen       then                              cohort week
--   a      5 Jan 10:00      6 Jan 11:00, 12 Jan, 4 Feb        1
--   b      5 Jan 10:00      19 Jan                            1
--   c      7 Jan 10:00      8 Jan 09:00 (23 hours later)      1
--   d      11 Jan 23:00     12 Jan 01:00 (2 hours later)      1
--   e      13 Jan 10:00     14 Jan 12:00, 27 Jan              2
--   f      14 Jan 10:00                                       2
--   g      20 Jan 10:00     27 Jan 10:00                      3
--   h      1 Mar 10:00                                        8
--   z      29 Dec (before)  6 Jan                             none: seen before the first week
--   (one session with no visitor id on 5 Jan: never part of a cohort)
--
-- Cohort    size  wk0 wk1 wk2 wk3 wk4 wk5 wk6 wk7
-- week 1      4    4   2   1   0   1   0   0   0    (wk1: a and d. wk2: b. wk4: a)
-- week 2      2    2   0   1   0   0   0   0        (wk2: e)
-- week 3      1    1   1   0   0   0   0            (wk1: g)
-- week 8      1    1
--
-- Day 1:  seven are old enough (not h). a came back 25 hours on, e 26 hours on. 2 of 7.
-- Day 7:  a and g came back exactly seven days on. 2 of 7.
-- Day 30: only a. 1 of 7.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(12);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'audience-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'audience-b@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain) values
  ('e0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Return', 'return', 'return.test');

insert into paddie.sessions (project_id, session_key, visitor_id, started_at, last_seen_at, duration_ms)
select 'e0000000-0000-0000-0000-00000000000a', coalesce(v.who, 'anon') || '-' || v.n, v.who, v.at::timestamptz, v.at::timestamptz, v.ms
from (values
  ('a', 1, '2026-01-05 10:00Z', 15000), ('a', 2, '2026-01-06 11:00Z', 0), ('a', 3, '2026-01-12 10:00Z', 0), ('a', 4, '2026-02-04 10:00Z', 0),
  ('b', 1, '2026-01-05 10:00Z', 45000), ('b', 2, '2026-01-19 10:00Z', 0),
  ('c', 1, '2026-01-07 10:00Z', 120000), ('c', 2, '2026-01-08 09:00Z', 0),
  ('d', 1, '2026-01-11 23:00Z', 300000), ('d', 2, '2026-01-12 01:00Z', 0),
  ('e', 1, '2026-01-13 10:00Z', 700000), ('e', 2, '2026-01-14 12:00Z', 0), ('e', 3, '2026-01-27 10:00Z', 0),
  ('f', 1, '2026-01-14 10:00Z', 0),
  ('g', 1, '2026-01-20 10:00Z', 0), ('g', 2, '2026-01-27 10:00Z', 0),
  ('h', 1, '2026-03-01 10:00Z', 0),
  ('z', 1, '2025-12-29 10:00Z', 0), ('z', 2, '2026-01-06 10:00Z', 0),
  (null, 1, '2026-01-05 12:00Z', 0)
) v (who, n, at, ms);

-- One visit with two pages, for the journey.
insert into paddie.events (project_id, session_id, type, name, path, properties, created_at)
select s.project_id, s.id, v.type, v.name, v.path, v.props::jsonb, s.started_at + v.after * interval '1 second'
from paddie.sessions s
join (values
  ('pageview', null, '/', '{}', 0),
  ('heartbeat', null, '/', '{"ms": 5000}', 5),
  ('pageview', null, '/pricing', '{}', 6),
  ('custom', 'signup', '/pricing', '{}', 7)
) v (type, name, path, props, after) on true
where s.project_id = 'e0000000-0000-0000-0000-00000000000a' and s.session_key = 'a-1';

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';

create temporary view r as select
  'e0000000-0000-0000-0000-00000000000a'::uuid as p,
  '2026-01-05 00:00Z'::timestamptz as f,
  '2026-03-02 00:00Z'::timestamptz as u,
  array(select '2026-01-05 00:00Z'::timestamptz + n * interval '7 days' from generate_series(0, 7) n) as weeks;

select is(
  (select paddie.retention(r.p, r.f, r.u, r.weeks) -> 'sizes' from r),
  '[4, 2, 1, 0, 0, 0, 0, 1]'::jsonb, 'cohort sizes match the hand count');
select is(
  (select paddie.retention(r.p, r.f, r.u, r.weeks) -> 'returned' from r),
  '[[4,2,1,0,1,0,0,0], [2,0,1,0,0,0,0], [1,1,0,0,0,0], [0,0,0,0,0], [0,0,0,0], [0,0,0], [0,0], [1]]'::jsonb,
  'the retention grid matches the hand count');
select is(
  (select paddie.retention(r.p, r.f, r.u, r.weeks) -> 'days' from r),
  '[[2, 7], [2, 7], [1, 7]]'::jsonb, 'day 1, 7 and 30 retention match the hand count');

select is(
  (select paddie.audience(r.p, r.f, r.u) from r),
  '{"identified": true, "durations": [14, 1, 1, 1, 1, 1], "frequency": [4, 4, 1, 1, 0], "firstTime": 3, "returning": 7}'::jsonb,
  'session lengths, visits per visitor, and who came back');
select is(
  (select paddie.new_visitors(r.p, array[r.f, r.f + interval '7 days'], r.f + interval '14 days') from r),
  '{7,5,2}'::bigint[], 'new visitors in total and by week, without the one seen before');

select is(
  (select j -> 'pages' from r, lateral jsonb_array_elements(paddie.journeys(r.p, r.f, r.u)) j),
  '[{"path": "/", "at": 1767607200000, "seconds": 5}, {"path": "/pricing", "at": 1767607206000, "seconds": 0}]'::jsonb,
  'only the visit with two pages is a journey, page by page');
select is(
  (select jsonb_build_array(j -> 'isNew', j -> 'events' -> 0 -> 'name', left(j ->> 'visitorId', 2))
   from r, lateral jsonb_array_elements(paddie.journeys(r.p, r.f, r.u)) j),
  '[true, "signup", "v-"]'::jsonb, 'the journey has its events and shows no browser id');

-- Another account.
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is(
  (select paddie.audience(r.p, r.f, r.u) ->> 'identified' from r), 'false', 'another account sees no visitors');
select is((select paddie.journeys(r.p, r.f, r.u) from r), '[]'::jsonb, 'another account sees no journeys');

-- paddie.identify()
reset role;
insert into paddie.events (project_id, session_id, type, properties)
select s.project_id, s.id, 'identify',
  case s.session_key when 'anon-1' then '{"id": "customer-7"}'::jsonb else '{"id": "[email]"}'::jsonb end
from paddie.sessions s
where s.project_id = 'e0000000-0000-0000-0000-00000000000a' and s.session_key in ('anon-1', 'h-1');

select is(
  (select visitor_id from paddie.sessions where project_id = 'e0000000-0000-0000-0000-00000000000a' and session_key = 'anon-1'),
  'id:customer-7', 'identify recognises the visitor');
select is(
  (select visitor_id from paddie.sessions where project_id = 'e0000000-0000-0000-0000-00000000000a' and session_key = 'h-1'),
  'h', 'an id that was redacted is ignored');
select ok(
  exists (select 1 from paddie.rollup_dirty where project_id = 'e0000000-0000-0000-0000-00000000000a'),
  'figures are worked out again afterwards');

select * from finish();
rollback;
