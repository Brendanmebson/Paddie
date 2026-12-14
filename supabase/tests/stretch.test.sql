-- Phase 9: plan features, invitations, share links, ad spend and session replay.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(27);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'stretch-owner@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'Stretch-Guest@example.test'),
  ('a0000000-0000-0000-0000-000000000003', 'stretch-other@example.test');
insert into paddie.projects (id, owner_id, name, slug, primary_domain, allowed_origins) values
  ('e0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'Stretch', 'stretch', 'stretch.test', '{https://stretch.test}');
insert into paddie.project_keys (project_id, write_key) values ('e0000000-0000-0000-0000-00000000000a', 'pk_live_stretch');
insert into paddie.sessions (project_id, session_key, utm_campaign, entry_path) values
  ('e0000000-0000-0000-0000-00000000000a', 'session-one', 'Spring', '/'),
  ('e0000000-0000-0000-0000-00000000000a', 'session-two', 'spring', '/');
insert into paddie.goals (project_id, name, kind, match) values ('e0000000-0000-0000-0000-00000000000a', 'Saw it', 'url', '/done');
insert into paddie.events (project_id, session_id, type, path)
select project_id, id, 'pageview', '/done' from paddie.sessions where session_key = 'session-one';
create temporary table kept (what text primary key, token text);
grant all on kept to authenticated;

-- Invitations.
set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';
insert into kept select 'invite', paddie.invite('e0000000-0000-0000-0000-00000000000a', ' Stretch-guest@example.test ', 'viewer');
select is((select email from paddie.invitations), 'stretch-guest@example.test', 'the owner invites an address');
select throws_ok($$ select token_hash from paddie.invitations $$, '42501', null, 'and cannot read the link back');

set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000003", "role": "authenticated"}';
select throws_ok($$ select paddie.invite('e0000000-0000-0000-0000-00000000000a', 'x@example.test', 'editor') $$,
  '42501', null, 'someone else cannot invite');
select throws_ok($$ select paddie.accept_invitation((select token from kept where what = 'invite')) $$,
  '42501', null, 'a link is no use to another address');
select is((select count(*)::integer from paddie.members('e0000000-0000-0000-0000-00000000000a')), 0, 'or to list members');

set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select is(paddie.accept_invitation((select token from kept where what = 'invite')),
  'e0000000-0000-0000-0000-00000000000a'::uuid, 'the invited person joins');
select is((select count(*)::integer from paddie.members('e0000000-0000-0000-0000-00000000000a')), 2, 'and sees who has access');
select throws_ok($$ select paddie.accept_invitation((select token from kept where what = 'invite')) $$,
  'P0002', null, 'the link works once');
select throws_ok($$ select paddie.share('e0000000-0000-0000-0000-00000000000a') $$, '42501', null, 'a viewer cannot make it public');
select throws_ok($$ insert into paddie.ad_spend (project_id, date, platform, campaign, spend)
  values ('e0000000-0000-0000-0000-00000000000a', current_date, 'google', 'x', 1) $$, '42501', null, 'or add ad spend');
select is_empty($$ update paddie.projects set replay = true returning id $$, 'or switch recording on');

-- Ad spend.
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';
insert into paddie.ad_spend (project_id, date, platform, campaign, spend, clicks)
values ('e0000000-0000-0000-0000-00000000000a', (now() at time zone 'UTC')::date, 'google', 'SPRING', 40, 12);
select results_eq(
  $$ select campaign, spend, clicks, sessions, converted from paddie.ad_report('e0000000-0000-0000-0000-00000000000a', now() - interval '1 day', now() + interval '1 minute') $$,
  $$ values ('SPRING', 40::numeric, 12::bigint, 2::bigint, 1::bigint) $$, 'spend sits beside the visits and conversions it brought');

-- Sharing.
insert into kept select 'share', paddie.share('e0000000-0000-0000-0000-00000000000a');
select is(paddie.share('e0000000-0000-0000-0000-00000000000a'), (select token from kept where what = 'share'), 'sharing twice keeps the same link');
select throws_ok($$ select paddie.shared_report('x', 7) $$, '42501', null, 'the report is only for the server');
reset role;
select is((select paddie.shared_report(token, 7) -> 'totals' ->> 'sessions' from kept where what = 'share'), '2', 'the public page has the totals');
select is((select jsonb_array_length(paddie.shared_report(token, 7) -> 'series') from kept where what = 'share'), 7, 'and a day each');
select is(paddie.shared_report('not-a-token', 7), null, 'a wrong link shows nothing');

-- Replay.
select is(paddie.replay_ingest('pk_live_stretch', 'https://stretch.test', 'session-one', '[{"type": 4}]'), 'forbidden', 'nothing is recorded until it is switched on');
set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}';
update paddie.projects set replay = true where id = 'e0000000-0000-0000-0000-00000000000a';
select throws_ok($$ select paddie.replay_ingest('pk_live_stretch', 'https://stretch.test', 's', '[]') $$, '42501', null, 'recordings only arrive through the server');
reset role;
select is(paddie.replay_ingest('pk_live_stretch', 'https://evil.test', 'session-one', '[{"type": 4}]'), 'forbidden', 'another origin is refused');
select is(paddie.replay_ingest('pk_live_stretch', 'https://stretch.test', 'session-one', '[{"type": 4}]'), 'ok', 'a chunk is stored');
select is(paddie.replay_ingest('pk_live_stretch', 'https://stretch.test', 'session-one',
  jsonb_build_array(repeat('x', 8388608))), 'full', 'a session stops at its limit');

set local role authenticated;
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000002", "role": "authenticated"}';
select results_eq($$ select entry_path from paddie.replay_list('e0000000-0000-0000-0000-00000000000a') $$, $$ values ('/') $$, 'a member sees the recording');
select is((select count(*)::integer from paddie.replay_chunks), 1, 'and can play it');
set local request.jwt.claims = '{"sub": "a0000000-0000-0000-0000-000000000003", "role": "authenticated"}';
select is((select count(*)::integer from paddie.replays) + (select count(*)::integer from paddie.replay_chunks)
  + (select count(*)::integer from paddie.ad_spend), 0, 'someone else sees none of it');
reset role;

-- A plan without a feature.
delete from paddie_private.plan_features where feature = 'replay';
select is(paddie.replay_ingest('pk_live_stretch', 'https://stretch.test', 'session-one', '[{"type": 4}]'), 'forbidden', 'a plan without replay records nothing');
select is(paddie.has_feature('e0000000-0000-0000-0000-00000000000a', 'sharing'), true, 'its other features stay');

select * from finish();
rollback;
