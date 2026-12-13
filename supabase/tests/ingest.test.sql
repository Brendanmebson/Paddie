begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c1', 'ingest@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain, allowed_origins)
values ('10000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'Ingest', 'ingest-test', 'site.test', '{https://site.test}');
insert into paddie.project_keys (project_id, write_key) values ('10000000-0000-0000-0000-0000000000c1', 'pk_test_live');
insert into paddie.project_keys (project_id, write_key, revoked_at) values ('10000000-0000-0000-0000-0000000000c1', 'pk_test_revoked', now());

select is(paddie.ingest('pk_test_live', 'https://site.test', 'session-0001', null, '{"country":"Nigeria","device":"mobile"}',
  jsonb_build_array(jsonb_build_object('type', 'pageview', 'at', now(), 'path', '/', 'referrer_host', 'google.com'))),
  'ok', 'a valid page view is accepted');
select is(paddie.ingest('pk_test_live', 'https://evil.test', 'session-0002', null, '{}',
  jsonb_build_array(jsonb_build_object('type', 'pageview', 'at', now()))), 'forbidden', 'another origin is rejected');
select is(paddie.ingest('pk_test_revoked', 'https://site.test', 'session-0002', null, '{}',
  jsonb_build_array(jsonb_build_object('type', 'pageview', 'at', now()))), 'forbidden', 'a revoked key is rejected');
select is((select count(*) from paddie.events where project_id = '10000000-0000-0000-0000-0000000000c1'), 1::bigint,
  'rejected batches record nothing');
select ok((select is_bounce from paddie.sessions where session_key = 'session-0001'), 'one page view is a bounce');

select is(paddie.ingest('pk_test_live', 'https://site.test', 'session-0001', null, '{}', jsonb_build_array(
  jsonb_build_object('type', 'heartbeat', 'at', now(), 'path', '/', 'delta', 15000),
  jsonb_build_object('type', 'pageleave', 'at', now(), 'path', '/', 'delta', 4000),
  jsonb_build_object('type', 'pageview', 'at', now(), 'path', '/next'))), 'ok', 'a follow-up batch is accepted');
select is((select duration_ms from paddie.sessions where session_key = 'session-0001'), 19000, 'visible time adds up');
select results_eq(
  $$select entry_path, exit_path, is_bounce, country, referrer_host from paddie.sessions where session_key = 'session-0001'$$,
  $$values ('/', '/next', false, 'Nigeria', 'google.com')$$, 'the session keeps its entry and tracks its exit');

select is(paddie.ingest('pk_test_live', 'https://site.test', 'session-flood', null, '{}',
  (select jsonb_agg(jsonb_build_object('type', 'custom', 'at', now())) from generate_series(1, 301))),
  'limited', 'a session over its per-minute limit is refused');

set local role authenticated;
select throws_ok($$select paddie.ingest('pk_test_live', 'https://site.test', 's', null, '{}', '[]')$$, '42501', null,
  'signed-in users cannot call ingest');
set local role anon;
select throws_ok($$select paddie.ingest('pk_test_live', 'https://site.test', 's', null, '{}', '[]')$$, '42501', null,
  'visitors cannot call ingest');
reset role;
select is((select count(*) from paddie.sessions where session_key = 'session-flood'), 0::bigint, 'a limited batch records nothing');

select * from finish();
rollback;
