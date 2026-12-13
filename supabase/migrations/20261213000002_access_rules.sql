-- Row Level Security. Roles: owner manages everything, editor manages saved items, viewer reads.
-- The ingest function and rollups use service_role, which bypasses these rules.

create schema if not exists paddie_private;

-- Signed-out visitors (anon) get no access to the schema at all.
grant usage on schema paddie to authenticated, service_role;

-- Projects where the signed-in user holds one of the given roles.
-- security definer so that policies on project_members do not recurse into themselves.
create function paddie_private.project_ids(roles text[] default array['owner', 'editor', 'viewer'])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select project_id from paddie.project_members
  where user_id = (select auth.uid()) and role = any (roles)
$$;

revoke all on function paddie_private.project_ids(text[]) from public;
grant usage on schema paddie_private to authenticated;
grant execute on function paddie_private.project_ids(text[]) to authenticated;

create function paddie_private.add_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into paddie.project_members (project_id, user_id, role) values (new.id, new.owner_id, 'owner');
  return new;
end
$$;

create trigger add_owner_membership
after insert on paddie.projects
for each row execute function paddie_private.add_owner_membership();

create function paddie_private.audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  project uuid := (changed ->> 'project_id')::uuid;
begin
  -- Skipped while the whole project is being deleted, when there is nothing left to log against.
  if exists (select 1 from paddie.projects where id = project) then
    insert into paddie.audit_log (project_id, actor_id, action, target)
    values (project, auth.uid(), tg_table_name || '.' || lower(tg_op),
            coalesce(changed ->> 'id', changed ->> 'user_id'));
  end if;
  return null;
end
$$;

create trigger audit after insert or update or delete on paddie.project_keys
for each row execute function paddie_private.audit();
create trigger audit after insert or update or delete on paddie.project_members
for each row execute function paddie_private.audit();

-- Start from nothing, then grant only what the dashboard needs.
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'project_keys', 'project_members', 'sessions', 'events', 'goals', 'funnels', 'reports',
    'dashboards', 'alerts', 'annotations', 'rollup_hourly', 'rollup_daily', 'audit_log'
  ] loop
    execute format('alter table paddie.%I enable row level security', t);
    execute format('revoke all on table paddie.%I from anon, authenticated', t);
    execute format('grant all on table paddie.%I to service_role', t);
  end loop;
end
$$;

-- projects. plan and owner_id are not writable by users.
grant select, delete on paddie.projects to authenticated;
grant insert (id, name, slug, primary_domain, allowed_origins, timezone, currency, retention_days)
  on paddie.projects to authenticated;
grant update (name, slug, primary_domain, allowed_origins, timezone, currency, retention_days)
  on paddie.projects to authenticated;

-- The owner_id test lets "insert ... returning" see the row before the membership trigger's row is visible.
create policy "members read" on paddie.projects for select to authenticated
  using (owner_id = (select auth.uid()) or id in (select paddie_private.project_ids()));
create policy "users create their own" on paddie.projects for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner updates" on paddie.projects for update to authenticated
  using (id in (select paddie_private.project_ids(array['owner'])))
  with check (id in (select paddie_private.project_ids(array['owner'])));
create policy "owner deletes" on paddie.projects for delete to authenticated
  using (id in (select paddie_private.project_ids(array['owner'])));

-- project_keys. The key text is always generated; revoking is the only update.
grant select on paddie.project_keys to authenticated;
grant insert (project_id) on paddie.project_keys to authenticated;
grant update (revoked_at) on paddie.project_keys to authenticated;

create policy "members read" on paddie.project_keys for select to authenticated
  using (project_id in (select paddie_private.project_ids()));
create policy "owner creates" on paddie.project_keys for insert to authenticated
  with check (project_id in (select paddie_private.project_ids(array['owner'])));
create policy "owner revokes" on paddie.project_keys for update to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner'])))
  with check (project_id in (select paddie_private.project_ids(array['owner'])));

-- project_members. The owner row is created by trigger and cannot be changed or granted here.
grant select, insert, delete on paddie.project_members to authenticated;
grant update (role) on paddie.project_members to authenticated;

create policy "members read" on paddie.project_members for select to authenticated
  using (project_id in (select paddie_private.project_ids()));
create policy "owner adds" on paddie.project_members for insert to authenticated
  with check (role <> 'owner' and project_id in (select paddie_private.project_ids(array['owner'])));
create policy "owner changes roles" on paddie.project_members for update to authenticated
  using (role <> 'owner' and project_id in (select paddie_private.project_ids(array['owner'])))
  with check (role <> 'owner' and project_id in (select paddie_private.project_ids(array['owner'])));
create policy "owner removes" on paddie.project_members for delete to authenticated
  using (role <> 'owner' and project_id in (select paddie_private.project_ids(array['owner'])));

-- Collected data is read-only for users. Only ingest and rollups write it.
do $$
declare t text;
begin
  foreach t in array array['sessions', 'events', 'rollup_hourly', 'rollup_daily'] loop
    execute format('grant select on paddie.%I to authenticated', t);
    execute format(
      'create policy "members read" on paddie.%I for select to authenticated '
      'using (project_id in (select paddie_private.project_ids()))', t);
  end loop;
end
$$;

-- Saved items: members read, owners and editors write.
do $$
declare t text;
begin
  foreach t in array array['goals', 'funnels', 'reports', 'dashboards', 'annotations', 'alerts'] loop
    execute format('grant select, insert, update, delete on paddie.%I to authenticated', t);
    if t <> 'alerts' then
      execute format(
        'create policy "members read" on paddie.%I for select to authenticated '
        'using (project_id in (select paddie_private.project_ids()))', t);
    end if;
    execute format(
      'create policy "editors insert" on paddie.%I for insert to authenticated '
      'with check (project_id in (select paddie_private.project_ids(array[''owner'', ''editor''])))', t);
    execute format(
      'create policy "editors update" on paddie.%I for update to authenticated '
      'using (project_id in (select paddie_private.project_ids(array[''owner'', ''editor'']))) '
      'with check (project_id in (select paddie_private.project_ids(array[''owner'', ''editor''])))', t);
    execute format(
      'create policy "editors delete" on paddie.%I for delete to authenticated '
      'using (project_id in (select paddie_private.project_ids(array[''owner'', ''editor''])))', t);
  end loop;
end
$$;

-- Webhook addresses often carry secrets, so viewers cannot read alerts.
create policy "editors read" on paddie.alerts for select to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));

grant select on paddie.audit_log to authenticated;
create policy "owner reads" on paddie.audit_log for select to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner'])));
