-- Phase 8: connections and their secrets, deploys, uptime incidents and service readings.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(26);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'monitor-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'monitor-b@example.test'),
  ('a0000000-0000-0000-0000-000000000003', 'monitor-viewer@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain) values
  ('d0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Watched', 'watched', 'watched.test');
insert into paddie.project_members (project_id, user_id, role)
values ('d0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000003', 'viewer');
insert into paddie.alerts (project_id, metric, comparator, threshold, channel, target) values
  ('d0000000-0000-0000-0000-00000000000a', 'deployFailed', 'above', 0, 'webhook', 'https://hooks.test/d'),
  ('d0000000-0000-0000-0000-00000000000a', 'monitorDown', 'above', 0, 'email', 'me@watched.test');

create temporary table made (provider text, id uuid);
grant all on made to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';
insert into made select 'github', paddie.connect('d0000000-0000-0000-0000-00000000000a', 'github', 'Repo', '', 'hook-secret-123');
insert into made select 'supabase', paddie.connect('d0000000-0000-0000-0000-00000000000a', 'supabase', 'Database', 'abcdefghijklmnopqrst', 'sbp_token_12345');
select is((select count(*)::integer from paddie.connections), 2, 'an owner connects services');
select throws_ok($$ select paddie.connect('d0000000-0000-0000-0000-00000000000a', 'supabase', 'Bad', '../other', 'sbp_token_12345') $$,
  '23514', null, 'a Supabase ref is checked');
select throws_ok($$ select * from paddie.hook_secret((select id from made where provider = 'github')) $$,
  '42501', null, 'the secret cannot be read back');
select throws_ok($$ insert into paddie.deployments (project_id, connection_id, external_id, status)
  values ('d0000000-0000-0000-0000-00000000000a', (select id from made where provider = 'github'), 'x', 'failed') $$,
  '42501', null, 'deploys cannot be made up from the dashboard');
insert into paddie.monitors (id, project_id, url) values ('d1000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-00000000000a', 'https://watched.test/');

set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000003", "role": "authenticated"}';
select throws_ok($$ select paddie.connect('d0000000-0000-0000-0000-00000000000a', 'github', 'Mine', '', 'hook-secret-123') $$,
  '42501', null, 'a viewer cannot connect anything');
select is((select count(*)::integer from paddie.monitors), 1, 'but sees the monitors');
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is((select count(*)::integer from paddie.connections) + (select count(*)::integer from paddie.monitors), 0, 'someone else sees nothing');
select throws_ok($$ select paddie.connect('d0000000-0000-0000-0000-00000000000a', 'github', 'Mine', '', 'hook-secret-123') $$,
  '42501', null, 'and cannot connect to it');
reset role;

select results_eq($$ select provider, secret from paddie.hook_secret((select id from made where provider = 'github')) $$,
  $$values ('github', 'hook-secret-123')$$, 'the hooks function gets the secret');
select is_empty($$ select * from paddie.hook_secret((select id from made where provider = 'supabase')) $$,
  'a service token is not a webhook secret');

-- Deploys.
select paddie.record_deployment(id, '{"id": "1", "status": "building", "environment": "Production", "branch": "main", "commit": "abcdef1234567"}') from made where provider = 'github';
select is((select count(*)::integer from paddie.annotations where project_id = 'd0000000-0000-0000-0000-00000000000a'), 0, 'nothing is marked while it builds');
select paddie.record_deployment(id, '{"id": "1", "status": "succeeded"}') from made where provider = 'github';
select paddie.record_deployment(id, '{"id": "1", "status": "succeeded"}') from made where provider = 'github';
select paddie.record_deployment(id, '{"id": "1", "status": "building"}') from made where provider = 'github';
select results_eq($$ select text from paddie.annotations where project_id = 'd0000000-0000-0000-0000-00000000000a' $$,
  $$values ('Deployed main (abcdef1)')$$, 'a finished deploy is marked once, however often it is delivered');
select is((select status from paddie.deployments), 'succeeded', 'and a late delivery does not undo it');

select paddie.record_deployment(id, '{"id": "2", "status": "failed", "environment": "Preview", "branch": "try"}') from made where provider = 'github';
select paddie.record_deployment(id, '{"id": "2", "status": "failed", "environment": "Preview", "branch": "try"}') from made where provider = 'github';
select is((select count(*)::integer from paddie.notifications where kind = 'deploy'), 1, 'a failed build raises one alert');
select is((select count(*)::integer from paddie.annotations where project_id = 'd0000000-0000-0000-0000-00000000000a'), 1, 'a preview build does not mark the charts');
select is((select status from paddie.connections where provider = 'github'), 'ok', 'the connection is working');

-- Uptime.
create temporary table claim as select paddie.claim_checks((select value from paddie_private.settings where key = 'notify_secret')) as c;
select is((select jsonb_build_array(jsonb_array_length(c -> 'monitors'), c -> 'services' -> 0 -> 'token') from claim),
  '[1, "sbp_token_12345"]'::jsonb, 'what is due is handed out with what is needed');
select is((select paddie.claim_checks((select value from paddie_private.settings where key = 'notify_secret'))),
  '{"monitors": [], "services": []}'::jsonb, 'and not again before its time');

select paddie.record_check('d1000000-0000-0000-0000-000000000001', false, 500, 40, 'Answered 500');
select is((select count(*)::integer from paddie.incidents), 0, 'one failure is not an outage');
select paddie.record_check('d1000000-0000-0000-0000-000000000001', false, 500, 41, 'Answered 500');
select paddie.record_check('d1000000-0000-0000-0000-000000000001', false, 500, 42, 'Answered 500');
select is((select jsonb_agg(payload ->> 'state') from paddie.notifications where kind = 'uptime'), '["down"]'::jsonb, 'two are, and it is said once');
select paddie.record_check('d1000000-0000-0000-0000-000000000001', true, 200, 100);
select is((select jsonb_build_array(count(*), count(ended_at)) from paddie.incidents), '[1, 1]'::jsonb, 'the incident closes');
select is((select count(*)::integer from paddie.notifications where kind = 'uptime' and payload ->> 'state' = 'recovered'), 1, 'and the recovery is said');
select is(
  (select jsonb_build_array(u -> 0 -> 'checks', u -> 0 -> 'upChecks', u -> 0 -> 'averageMs', u -> 0 -> 'down')
   from paddie.uptime('d0000000-0000-0000-0000-00000000000a', array[now() - interval '1 day'], now() + interval '1 minute') u),
  '[4, 1, 100, false]'::jsonb, 'uptime is the share of checks that passed');

-- Readings, and forgetting secrets.
select paddie.record_metrics(id, '[{"metric": "database_size", "value": 12345678, "unit": "bytes"}]') from made where provider = 'supabase';
select is((select value from paddie.service_metrics), 12345678::numeric, 'a reading is stored');
select paddie.record_metrics(id, '[]', 'The token was refused.') from made where provider = 'supabase';
select is((select jsonb_build_array(status, error) from paddie.connections where provider = 'supabase'),
  '["error", "The token was refused."]'::jsonb, 'a failure is shown on the connection');

create temporary table kept as select secret_id from paddie_private.connection_secrets;
delete from paddie.connections where project_id = 'd0000000-0000-0000-0000-00000000000a';
select is((select count(*)::integer from vault.secrets where id in (select secret_id from kept)), 0, 'deleting a connection deletes its secret');

select * from finish();
rollback;
