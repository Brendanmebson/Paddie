-- The Supabase project may be shared, so being signed in is not enough to create a PADDIE project.
-- Only accounts listed here can. Add one from the SQL editor:
--   insert into paddie.creators (user_id) select id from auth.users where email = 'you@example.com';

create table paddie.creators (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table paddie.creators enable row level security;
revoke all on table paddie.creators from anon, authenticated;
grant all on table paddie.creators to service_role;

create function paddie_private.can_create()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from paddie.creators where user_id = (select auth.uid()))
$$;
revoke all on function paddie_private.can_create() from public;
grant execute on function paddie_private.can_create() to authenticated;

drop policy "users create their own" on paddie.projects;
create policy "approved users create their own" on paddie.projects for insert to authenticated
  with check (owner_id = (select auth.uid()) and (select paddie_private.can_create()));
