-- Phase 4: a known three-step flow must give the exact drop-off, plus goals and form counts.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(12);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'conversions-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'conversions-b@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain) values
  ('e0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Shop', 'shop', 'shop.test');
insert into paddie.goals (id, project_id, name, kind, match, value) values
  ('90000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-00000000000a', 'Thank you', 'url', '/thank-you', 10),
  ('90000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-00000000000a', 'Signup', 'event', 'signup', 5);

create temporary table t as select date_trunc('day', now() - interval '3 days', 'UTC') as d;
grant select on t to authenticated;

-- s7 is on the second day, from a phone.
insert into paddie.sessions (project_id, session_key, started_at, last_seen_at, device_type)
select 'e0000000-0000-0000-0000-00000000000a', v.key, t.d + v.after, t.d + v.after, v.device
from t, (values
  ('s1', interval '9 hours', 'desktop'), ('s2', interval '9 hours', 'desktop'), ('s3', interval '9 hours', 'desktop'),
  ('s4', interval '9 hours', 'desktop'), ('s5', interval '9 hours', 'desktop'), ('s6', interval '9 hours', 'desktop'),
  ('s7', interval '33 hours', 'mobile')
) v (key, after, device);

insert into paddie.events (project_id, session_id, type, name, path, properties, created_at)
select 'e0000000-0000-0000-0000-00000000000a', s.id, v.type, v.name, v.path, v.props::jsonb, s.started_at + v.after * interval '1 second'
from paddie.sessions s
join (values
  -- All three steps.
  ('s1', 'pageview', null, '/pricing', '{}', 0),
  ('s1', 'custom', 'signup', '/pricing', '{"value": 49}', 1),
  ('s1', 'form_submit', 'contact', '/pricing', '{"ok": true}', 2),
  ('s1', 'pageview', null, '/thank-you', '{}', 3),
  -- Stops after the second step.
  ('s2', 'pageview', null, '/pricing', '{}', 0),
  ('s2', 'custom', 'signup', '/pricing', '{}', 1),
  ('s2', 'form_submit', 'contact', '/pricing', '{"ok": false}', 2),
  ('s2', 'form_submit', 'contact', '/pricing', '{"ok": true}', 3),
  -- Stops after the first.
  ('s3', 'pageview', null, '/pricing', '{}', 0),
  ('s3', 'form_submit', 'newsletter', '/pricing', '{"ok": true}', 1),
  -- Signs up before seeing the pricing page, so only the first step counts.
  ('s4', 'custom', 'signup', '/', '{}', 0),
  ('s4', 'pageview', null, '/pricing', '{}', 1),
  ('s4', 'pageview', null, '/thank-you', '{}', 2),
  -- Never enters the funnel.
  ('s5', 'pageview', null, '/thank-you', '{}', 0),
  -- The signup failed.
  ('s6', 'pageview', null, '/pricing', '{}', 0),
  ('s6', 'custom', 'signup', '/pricing', '{"ok": false}', 1),
  ('s6', 'pageview', null, '/thank-you', '{}', 2),
  ('s7', 'pageview', null, '/pricing', '{}', 0),
  ('s7', 'custom', 'signup', '/pricing', '{"value": "lots"}', 1),
  ('s7', 'pageview', null, '/thank-you', '{}', 2)
) v (key, type, name, path, props, after) on v.key = s.session_key
where s.project_id = 'e0000000-0000-0000-0000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';

create temporary view r as select
  'e0000000-0000-0000-0000-00000000000a'::uuid as p, t.d as f, t.d + interval '2 days' as u,
  array[t.d, t.d + interval '1 day'] as starts,
  '[{"kind": "url", "match": "/pricing"}, {"kind": "event", "match": "signup"}, {"kind": "url", "match": "/thank-you"}]'::jsonb as steps
from t;

select results_eq(
  $q$ select x.step, x.sessions from r, lateral paddie.funnel(r.p, r.f, r.u, r.steps) x $q$,
  $q$ values (1, 6::bigint), (2, 3::bigint), (3, 2::bigint) $q$,
  'the three-step funnel reports the exact drop-off');
select results_eq(
  $q$ select x.sessions from r, lateral paddie.funnel(r.p, r.f, r.u, r.steps, '{"device": "mobile"}') x $q$,
  $q$ values (1::bigint), (1::bigint), (1::bigint) $q$,
  'the funnel follows the filters');
select results_eq(
  $q$ select x.sessions from r, lateral paddie.funnel(r.p, r.f, r.u,
    '[{"kind": "url", "match": "/pricing"}, {"kind": "url", "match": "/pricing"}]') x $q$,
  $q$ values (6::bigint), (0::bigint) $q$,
  'one page view cannot count for two steps');
select results_eq(
  $q$ select x.sessions from r, lateral paddie.funnel(r.p, r.f, r.u,
    '[{"kind": "url", "match": "/nowhere"}, {"kind": "url", "match": "/pricing"}]') x $q$,
  $q$ values (0::bigint), (0::bigint) $q$,
  'a funnel nobody enters is all zeros');

select results_eq(
  $q$ select g.conversions[1], g.value[1]::integer from r, lateral paddie.goal_rows(r.p, r.starts, r.u) g
      where g.goal_id is not null order by g.goal_id $q$,
  $q$ values (5::bigint, 50), (4::bigint, 64) $q$,
  'each goal counts a session once, and event values win over the goal value');
select results_eq(
  $q$ select g.conversions, g.sessions from r, lateral paddie.goal_rows(r.p, r.starts, r.u) g where g.goal_id is null $q$,
  $q$ values ('{6,5,1}'::bigint[], '{7,6,1}'::bigint[]) $q$,
  'sessions that completed any goal, over all sessions, in total and by day');
select results_eq(
  $q$ select g.conversions from r, lateral paddie.goal_rows(r.p, r.starts, r.u) g
      where g.goal_id = '90000000-0000-0000-0000-000000000002' $q$,
  $q$ values ('{4,3,1}'::bigint[]) $q$,
  'one goal by day');
select results_eq(
  $q$ select g.sessions from r, lateral paddie.goal_rows(r.p, r.starts, r.u, '{"device": "tablet"}') g $q$,
  $q$ values ('{0,0,0}'::bigint[]) $q$, 'no sessions gives a single row of zeros');

select results_eq(
  $q$ select x.form, x.success, x.failure from r, lateral paddie.forms(r.p, r.f, r.u) x $q$,
  $q$ values ('contact', 2::bigint, 1::bigint), ('newsletter', 1::bigint, 0::bigint) $q$,
  'form submissions by form');

-- Another account.
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select results_eq(
  $q$ select x.sessions from r, lateral paddie.funnel(r.p, r.f, r.u, r.steps) x $q$,
  $q$ values (0::bigint), (0::bigint), (0::bigint) $q$, 'another account sees no funnel counts');
select results_eq(
  $q$ select g.goal_id, g.sessions from r, lateral paddie.goal_rows(r.p, r.starts, r.u) g $q$,
  $q$ values (null::uuid, '{0,0,0}'::bigint[]) $q$, 'another account sees no conversions');
select is_empty($q$ select x.* from r, lateral paddie.forms(r.p, r.f, r.u) x $q$, 'another account sees no forms');

select * from finish();
rollback;
