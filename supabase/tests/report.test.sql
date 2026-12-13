-- The Phase 2 acceptance test: visitor, session and page view counts for a known dataset.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(18);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'report-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'report-b@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain, timezone) values
  ('c0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Known', 'known', 'known.test', 'Africa/Lagos');

-- Local midnight three days ago; the two days of data are over, whenever this runs.
create temporary table t as select date_trunc('day', now() - interval '3 days', 'Africa/Lagos') as d1;
grant select on t to authenticated;

insert into paddie.sessions
  (id, project_id, session_key, visitor_id, started_at, last_seen_at, duration_ms, entry_path, exit_path, country, device_type, referrer_host, utm_medium, is_bounce)
select v.id::uuid, 'c0000000-0000-0000-0000-00000000000a', v.key, v.visitor, t.d1 + v.at, t.d1 + v.at, v.ms, v.entry, v.exit, v.country, v.device, v.ref, v.medium, v.bounce
from t, (values
  ('d0000000-0000-0000-0000-000000000001', 's1', null, interval '9 hours', 40000, '/', '/pricing', 'Nigeria', 'desktop', null, null, false),
  ('d0000000-0000-0000-0000-000000000002', 's2', null, interval '9 hours 30 minutes', 2000, '/', '/', 'Ghana', 'mobile', 'google.com', null, true),
  ('d0000000-0000-0000-0000-000000000003', 's3', 'v1', interval '34 hours', 30000, '/', '/', 'Nigeria', 'desktop', null, 'cpc', true),
  -- 23:30 local on the second day, which is already the next half of the night in UTC.
  ('d0000000-0000-0000-0000-000000000004', 's4', 'v1', interval '47 hours 30 minutes', 5000, '/pricing', '/pricing', 'Nigeria', 'desktop', 'known.test', null, true)
) v (id, key, visitor, at, ms, entry, exit, country, device, ref, medium, bounce);

insert into paddie.events (project_id, session_id, type, path, properties, created_at)
select 'c0000000-0000-0000-0000-00000000000a', s.id, v.type, v.path, v.props::jsonb, s.started_at + v.after
from paddie.sessions s
join (values
  ('s1', 'pageview', '/', '{}', interval '0'),
  ('s1', 'heartbeat', '/', '{"ms": 15000}', interval '15 seconds'),
  ('s1', 'pageleave', '/', '{"ms": 20000}', interval '20 seconds'),
  ('s1', 'pageview', '/pricing', '{}', interval '21 seconds'),
  ('s1', 'pageleave', '/pricing', '{"ms": 20000}', interval '41 seconds'),
  ('s2', 'pageview', '/', '{}', interval '0'),
  ('s2', 'pageleave', '/', '{"ms": "not a number"}', interval '2 seconds'),
  ('s3', 'pageview', '/', '{}', interval '0'),
  ('s4', 'pageview', '/pricing', '{}', interval '0')
) v (key, type, path, props, after) on v.key = s.session_key
where s.project_id = 'c0000000-0000-0000-0000-00000000000a';

create function pg_temp.report(dimension text, series boolean default false, filters jsonb default '{}', shift interval default '0')
returns table (bucket integer, key text, users bigint, sessions bigint, pageviews bigint, bounces bigint, duration_ms bigint, entrances bigint, exits bigint)
language sql
as $$
  select r.* from t, lateral paddie.report(
    'c0000000-0000-0000-0000-00000000000a', array[t.d1 + shift, t.d1 + interval '1 day'], t.d1 + interval '2 days', dimension, series, filters) r
$$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';

select results_eq(
  $q$ select bucket, users, sessions, pageviews, bounces, duration_ms from pg_temp.report('total', true) $q$,
  $q$ values (0, 3::bigint, 4::bigint, 5::bigint, 2::bigint, 77000::bigint),
             (1, 2::bigint, 2::bigint, 3::bigint, 1::bigint, 42000::bigint),
             (2, 1::bigint, 2::bigint, 2::bigint, 1::bigint, 35000::bigint) $q$,
  'totals and daily series: a returning visitor counts once over the range');

select results_eq(
  $q$ select key, sessions, users from pg_temp.report('channel') order by key $q$,
  $q$ values ('Direct', 2::bigint, 2::bigint), ('Organic search', 1::bigint, 1::bigint), ('Paid', 1::bigint, 1::bigint) $q$,
  'channels, with a self-referral counted as direct');

select results_eq(
  $q$ select key, sessions, pageviews, entrances, exits, bounces, duration_ms from pg_temp.report('path') order by key $q$,
  $q$ values ('/', 3::bigint, 3::bigint, 3::bigint, 2::bigint, 1::bigint, 20000::bigint),
             ('/pricing', 2::bigint, 2::bigint, 1::bigint, 2::bigint, 1::bigint, 20000::bigint) $q$,
  'pages: views, entrances, exits, bounces and time on page');

select results_eq($q$ select key, sessions from pg_temp.report('referrer') $q$, $q$ values ('google.com', 1::bigint) $q$, 'referrers');
select results_eq(
  $q$ select key, sessions from pg_temp.report('country') $q$,
  $q$ values ('Nigeria', 3::bigint), ('Ghana', 1::bigint) $q$, 'countries, largest first');

select results_eq(
  $q$ select users, sessions, pageviews from pg_temp.report('total', false, '{"country": "Nigeria"}') $q$,
  $q$ values (2::bigint, 3::bigint, 4::bigint) $q$, 'a filter is applied to raw data');
select results_eq(
  $q$ select users, sessions, pageviews from pg_temp.report('total', false, '{"path": "/pricing"}') $q$,
  $q$ values (2::bigint, 2::bigint, 3::bigint) $q$, 'a page filter keeps the whole session');
select results_eq(
  $q$ select sessions from pg_temp.report('total', false, '{"channel": "Paid"}') $q$, $q$ values (1::bigint) $q$, 'channel filter');

-- A range that does not start on an hour cannot use rollups, and must agree with them.
select results_eq(
  $q$ select users, sessions, pageviews, bounces, duration_ms from pg_temp.report('total', false, '{}', interval '1 second') $q$,
  $q$ select users, sessions, pageviews, bounces, duration_ms from pg_temp.report('total') $q$,
  'raw data and rollups give the same figures');

reset role;
select is((select count(*) from paddie.rollup_dirty where project_id = 'c0000000-0000-0000-0000-00000000000a'), 0::bigint, 'rollups were brought up to date');
select is(
  (select sum(sessions) from paddie.rollup_daily where project_id = 'c0000000-0000-0000-0000-00000000000a' and dimension = 'total'),
  4::bigint, 'daily rollups hold every session');
select is(
  (select sum(sessions) from paddie.rollup_hourly where project_id = 'c0000000-0000-0000-0000-00000000000a' and dimension = 'total'),
  4::bigint, 'hourly rollups hold every session');

-- A change to a session is picked up by the next read.
update paddie.sessions set country = 'Kenya' where session_key = 's2' and project_id = 'c0000000-0000-0000-0000-00000000000a';
set local role authenticated;
select results_eq(
  $q$ select key, sessions from pg_temp.report('country') $q$,
  $q$ values ('Nigeria', 3::bigint), ('Kenya', 1::bigint) $q$, 'a late change reaches the rollups');

-- A new time zone moves the day boundaries: 23:30 in Lagos is the next day in Nairobi.
update paddie.projects set timezone = 'Africa/Nairobi' where id = 'c0000000-0000-0000-0000-00000000000a';
reset role;
select paddie_private.refresh_all();
select is(
  (select count(distinct bucket) from paddie.rollup_daily where project_id = 'c0000000-0000-0000-0000-00000000000a'),
  3::bigint, 'a time zone change rebuilds the rollups');

insert into paddie.sessions (project_id, session_key, started_at, last_seen_at) values
  ('c0000000-0000-0000-0000-00000000000a', 'now', now(), now());
insert into paddie.events (project_id, session_id, type, path, created_at)
select project_id, id, 'pageview', '/now', now() from paddie.sessions where session_key = 'now' and project_id = 'c0000000-0000-0000-0000-00000000000a';

set local role authenticated;
select results_eq(
  $q$ select visitors from paddie.live() where project_id = 'c0000000-0000-0000-0000-00000000000a' $q$,
  $q$ values (1::bigint) $q$, 'live visitors');
select is(
  (select paddie.realtime('c0000000-0000-0000-0000-00000000000a') -> 'pages' -> 0 ->> 'path'), '/now', 'realtime pages');

set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is_empty($q$ select * from pg_temp.report('total') $q$, 'another account gets no figures');
select is(
  (select (paddie.realtime('c0000000-0000-0000-0000-00000000000a') ->> 'activeNow')::integer), 0, 'another account sees nothing live');

select * from finish();
rollback;
