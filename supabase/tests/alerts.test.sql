-- Phase 7: threshold alerts and scheduled reports, worked out by hand for a fixed set of visits.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(22);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'alerts-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'alerts-b@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain, timezone) values
  ('f0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Shop', 'shop', 'shop.test', 'Africa/Lagos'),
  ('f0000000-0000-0000-0000-00000000000b', 'a0000000-0000-0000-0000-000000000001', 'Empty', 'empty', 'empty.test', 'UTC');

-- "Now" is Monday 9 March 2026, 08:00 UTC (09:00 in Lagos).
create temporary table clock as select timestamptz '2026-03-09 08:00+00' as now;
grant select on clock to authenticated;

insert into paddie.sessions (project_id, session_key, started_at, last_seen_at, country, device_type, entry_path, is_bounce, duration_ms)
select 'f0000000-0000-0000-0000-00000000000a', key, at, at, country, 'desktop', '/', bounce, ms
from (values
  ('old', timestamptz '2026-02-01 10:00+00', 'Nigeria', true, 0),
  ('week', timestamptz '2026-03-03 10:00+00', 'Nigeria', true, 0),
  ('one', timestamptz '2026-03-08 10:00+00', 'Nigeria', false, 30000),
  ('two', timestamptz '2026-03-08 11:00+00', 'Ghana', true, 0),
  ('now', timestamptz '2026-03-09 07:30+00', 'Nigeria', true, 0)
) v (key, at, country, bounce, ms);
insert into paddie.events (project_id, session_id, type, path, created_at)
select s.project_id, s.id, 'pageview', v.path, s.started_at + v.after * interval '1 second'
from paddie.sessions s
join (values ('old', '/', 0), ('week', '/', 0), ('one', '/', 0), ('one', '/pricing', 5), ('two', '/', 0), ('now', '/', 0)) v (key, path, after)
  on v.key = s.session_key
where s.project_id = 'f0000000-0000-0000-0000-00000000000a';
insert into paddie.goals (project_id, name, kind, match, value)
values ('f0000000-0000-0000-0000-00000000000a', 'Pricing', 'url', '/pricing', 5);

-- The 24 hours to "now": three sessions, four page views, two bounces, one conversion worth 5.
select is(
  (select jsonb_build_array(m -> 'sessions', m -> 'users', m -> 'pageviews', round((m ->> 'bounceRate')::numeric, 4),
     m -> 'conversions', round((m ->> 'conversionRate')::numeric, 4), m -> 'revenue', m -> 'newUsers')
   from clock, lateral (select paddie_private.metrics('f0000000-0000-0000-0000-00000000000a', now - interval '24 hours', now) as m) x),
  '[3, 3, 4, 0.6667, 1, 0.3333, 5, 3]'::jsonb, 'metrics over a day');

insert into paddie.alerts (id, project_id, metric, comparator, threshold, period, channel, target, enabled) values
  ('f1000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'sessions', 'above', 2, 'day', 'webhook', 'https://hooks.test/a', true),
  ('f1000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-00000000000a', 'sessions', 'below', 2, 'hour', 'email', 'me@shop.test', true),
  ('f1000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-00000000000a', 'sessions', 'above', 0, 'day', 'webhook', 'https://hooks.test/off', false),
  -- A project that has never had a visit has not dropped below anything, and has no bounce rate.
  ('f1000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-00000000000b', 'sessions', 'below', 10, 'hour', 'webhook', 'https://hooks.test/b', true),
  ('f1000000-0000-0000-0000-000000000005', 'f0000000-0000-0000-0000-00000000000b', 'bounceRate', 'below', 0.5, 'day', 'webhook', 'https://hooks.test/b', true);

create temporary view fired as
  select alert_id, count(*)::integer as n from paddie.notifications where kind = 'alert' group by 1;

select paddie_private.evaluate_alerts(now) from clock;
select results_eq('select alert_id, n from fired order by 1',
  $$values ('f1000000-0000-0000-0000-000000000001'::uuid, 1), ('f1000000-0000-0000-0000-000000000002'::uuid, 1)$$,
  'the two alerts whose condition holds fire');
select is((select payload -> 'value' from paddie.notifications where alert_id = 'f1000000-0000-0000-0000-000000000001'),
  '3'::jsonb, 'with the value that crossed the line');

select paddie_private.evaluate_alerts(now + interval '1 minute') from clock;
select is((select sum(n)::integer from fired), 2, 'and not again while it still holds');

-- Two days on nothing is left in the window, so the first alert is ready again.
select paddie_private.evaluate_alerts(now + interval '2 days') from clock;
insert into paddie.sessions (project_id, session_key, started_at, last_seen_at)
select 'f0000000-0000-0000-0000-00000000000a', 'later' || n, now + interval '3 days', now + interval '3 days'
from clock, generate_series(1, 3) n;
select paddie_private.evaluate_alerts(now + interval '3 days 1 minute') from clock;
select is((select n from fired where alert_id = 'f1000000-0000-0000-0000-000000000001'), 2, 'it fires again after it stopped holding');

update paddie.alerts set threshold = 1 where id = 'f1000000-0000-0000-0000-000000000001';
select paddie_private.evaluate_alerts(now + interval '3 days 2 minutes') from clock;
select is((select n from fired where alert_id = 'f1000000-0000-0000-0000-000000000001'), 3, 'an edited alert starts afresh');

select lives_ok('select paddie_private.tick()', 'the minute job runs, with nowhere to send to yet');

select throws_ok($$
  insert into paddie.alerts (project_id, metric, comparator, threshold, channel, target)
  values ('f0000000-0000-0000-0000-00000000000a', 'sessions', 'above', 1, 'webhook', 'http://hooks.test/plain')
$$, '23514', null, 'a webhook must use https');

delete from paddie.notifications;
insert into paddie.reports (id, project_id, name, kind, config, send_every, send_hour, channel, target) values
  ('f2000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'Countries', 'table',
   '{"dimension": "country", "metrics": ["sessions", "conversions"]}', 'day', 8, 'webhook', 'https://hooks.test/r'),
  ('f2000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-00000000000a', 'Days', 'bar',
   '{"dimension": "date", "metrics": ["sessions", "conversions"]}', 'day', 9, 'webhook', 'https://hooks.test/r'),
  ('f2000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-00000000000a', 'Week', 'bar',
   '{"dimension": "device", "metrics": ["sessions"]}', 'week', 8, 'email', 'me@shop.test'),
  ('f2000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-00000000000a', 'Month', 'bar',
   '{"dimension": "channel", "metrics": ["sessions"]}', 'month', 8, 'email', 'me@shop.test'),
  ('f2000000-0000-0000-0000-000000000005', 'f0000000-0000-0000-0000-00000000000a', 'Late', 'bar',
   '{"dimension": "channel", "metrics": ["sessions"]}', 'day', 22, 'email', 'me@shop.test');

select is((select count(*)::integer from paddie_private.report_state), 5, 'a schedule is tracked from when it is saved');
update paddie_private.report_state set sent_for = '2026-03-01';

select paddie_private.queue_reports(now) from clock;
select results_eq('select payload ->> ''report'' from paddie.notifications order by 1',
  $$values ('Countries'), ('Days'), ('Week')$$,
  'at 09:00 on a Monday: the daily and weekly ones whose hour has come, not the monthly or the late one');
select is(
  (select jsonb_build_array(payload -> 'from', payload -> 'to', payload -> 'columns', payload -> 'rows')
   from paddie.notifications where payload ->> 'report' = 'Countries'),
  '["2026-03-08", "2026-03-08", ["sessions"], [{"key": "Ghana", "values": [1]}, {"key": "Nigeria", "values": [1]}]]'::jsonb,
  'yesterday by country, without the goal figure that is not worked out per country');
select is((select payload -> 'rows' from paddie.notifications where payload ->> 'report' = 'Days'),
  '[{"key": "2026-03-08", "values": [2, 1]}]'::jsonb, 'by date it has the conversions');
select is((select jsonb_build_array(payload -> 'from', payload -> 'rows' -> 0 -> 'values') from paddie.notifications where payload ->> 'report' = 'Week'),
  '["2026-03-02", [3]]'::jsonb, 'the week before');

select paddie_private.queue_reports(now + interval '5 minutes') from clock;
select is((select count(*)::integer from paddie.notifications), 3, 'each goes once');

-- Delivery.
update paddie.notifications set next_attempt_at = now() - interval '1 minute';
select throws_ok($$ select * from paddie.claim_notifications('wrong') $$, '42501', 'wrong secret', 'claiming needs the secret');
create temporary table claimed as
  select * from paddie.claim_notifications((select value from paddie_private.settings where key = 'notify_secret'));
select is((select count(*)::integer from claimed), 3, 'the waiting ones are handed out');
select is((select count(*)::integer from paddie.claim_notifications(
  (select value from paddie_private.settings where key = 'notify_secret'))), 0, 'and not twice at once');

select paddie.finish_notification(id) from claimed where payload ->> 'report' = 'Countries';
select paddie.finish_notification(id, 'answered 500') from claimed where payload ->> 'report' = 'Days';
select paddie.finish_notification(id, 'Email is not set up', true) from claimed where payload ->> 'report' = 'Week';
update paddie.notifications set next_attempt_at = now() - interval '1 minute';
select results_eq(
  $$select payload ->> 'report' from paddie.claim_notifications((select value from paddie_private.settings where key = 'notify_secret'))$$,
  $$values ('Days')$$, 'only a failure worth retrying comes back');

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';
select is((select count(*)::integer from paddie.notifications), 3, 'the owner sees what was sent');
select throws_ok($$ update paddie.notifications set sent_at = now() $$, '42501', null, 'but cannot change it');
select throws_ok($$ select * from paddie.claim_notifications('x') $$, '42501', null, 'or claim deliveries');
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is((select count(*)::integer from paddie.notifications), 0, 'someone else sees none of it');

select * from finish();
rollback;
