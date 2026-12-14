-- Phase 7: threshold alerts and scheduled reports. Once a minute the database decides what is due
-- and writes it to paddie.notifications. The paddie-notify function only delivers what is there.
--
-- An alert looks at the last hour or the last 24 hours, up to now. It fires when its condition
-- becomes true, and again only after the condition has been false, at most once per window.

alter table paddie.alerts
  add column period text not null default 'day' check (period in ('hour', 'day')),
  add constraint alerts_metric check (metric in ('users', 'sessions', 'pageviews', 'bounceRate', 'avgDuration',
    'pagesPerSession', 'conversions', 'conversionRate', 'revenue', 'newUsers')),
  add constraint alerts_target check (
    case channel when 'webhook' then target ~ '^https://' else target ~ '^[^\s@,]+@[^\s@,]+\.[^\s@,]+$' end);

alter table paddie.reports
  add column send_every text check (send_every in ('day', 'week', 'month')),
  add column send_hour smallint not null default 8 check (send_hour between 0 and 23),
  add column channel text check (channel in ('email', 'webhook')),
  add column target text check (char_length(target) <= 2048),
  add constraint reports_target check (send_every is null or coalesce(
    case channel when 'webhook' then target ~ '^https://' when 'email' then target ~ '^[^\s@,]+@[^\s@,]+\.[^\s@,]+$' end,
    false));

-- State that only the scheduler may write.
create table paddie_private.alert_state (
  alert_id uuid primary key references paddie.alerts (id) on delete cascade,
  firing boolean not null default false,
  fired_at timestamptz
);
create table paddie_private.report_state (
  report_id uuid primary key references paddie.reports (id) on delete cascade,
  sent_for date not null
);
create table paddie_private.settings (key text primary key, value text not null);
-- What the scheduler shows the notify function to prove the call is its own.
insert into paddie_private.settings
values ('notify_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- What has to be delivered, and the record of what was.
create table paddie.notifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references paddie.projects (id) on delete cascade,
  alert_id uuid references paddie.alerts (id) on delete set null,
  report_id uuid references paddie.reports (id) on delete set null,
  kind text not null check (kind in ('alert', 'report')),
  channel text not null check (channel in ('email', 'webhook')),
  target text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  error text
);
create index on paddie.notifications (project_id, created_at);
create index on paddie.notifications (next_attempt_at) where sent_at is null;

alter table paddie.notifications enable row level security;
revoke all on table paddie.notifications from anon, authenticated;
grant all on table paddie.notifications to service_role;
grant select on paddie.notifications to authenticated;
-- As with alerts: webhook addresses often carry secrets, so viewers cannot read them.
create policy "editors read" on paddie.notifications for select to authenticated
  using (project_id in (select paddie_private.project_ids(array['owner', 'editor'])));

-- Every headline figure for one window, by the same definitions as the dashboard.
-- Rates are null when there were no sessions.
create function paddie_private.metrics(p_project uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}')
returns jsonb
language sql
stable
set search_path = ''
as $$
  with f as (
    select * from paddie_private.facts(p_project, p_from, p_to, 'hour', p_filters, 'total') where dimension = 'total'
  ),
  t as (
    select coalesce(sum(sessions), 0) as sessions, coalesce(sum(anonymous), 0) as anonymous,
      coalesce(sum(pageviews), 0) as pageviews, coalesce(sum(bounces), 0) as bounces,
      coalesce(sum(duration_ms), 0) as ms,
      (select count(distinct v) from f, unnest(f.visitor_ids) v) as identified
    from f
  ),
  g as (
    select coalesce(sum(conversions[1]) filter (where goal_id is not null), 0) as conversions,
      coalesce(sum(value[1]) filter (where goal_id is not null), 0) as revenue,
      coalesce(sum(conversions[1]) filter (where goal_id is null), 0) as converted
    from paddie.goal_rows(p_project, array[p_from], p_to, p_filters)
  )
  select jsonb_build_object(
    'users', t.anonymous + t.identified,
    'newUsers', coalesce((paddie.new_visitors(p_project, array[p_from], p_to, p_filters))[1], 0),
    'sessions', t.sessions,
    'pageviews', t.pageviews,
    'bounceRate', t.bounces::numeric / nullif(t.sessions, 0),
    'avgDuration', t.ms / 1000.0 / nullif(t.sessions, 0),
    'pagesPerSession', t.pageviews::numeric / nullif(t.sessions, 0),
    'conversions', g.conversions,
    'conversionRate', g.converted::numeric / nullif(t.sessions, 0),
    'revenue', g.revenue)
  from t, g
$$;

create function paddie_private.evaluate_alerts(p_now timestamptz default now())
returns void
language plpgsql
set search_path = ''
as $$
declare
  a record;
  span interval;
  found numeric;
  crossed boolean;
  state paddie_private.alert_state;
begin
  for a in
    select al.*, p.name as project_name from paddie.alerts al join paddie.projects p on p.id = al.project_id
    where al.enabled
  loop
    -- One alert that cannot be worked out must not stop the others.
    begin
      span := case a.period when 'hour' then interval '1 hour' else interval '24 hours' end;
      found := (paddie_private.metrics(a.project_id, p_now - span, p_now) ->> a.metric)::numeric;
      crossed := coalesce(case a.comparator when 'above' then found > a.threshold else found < a.threshold end, false);
      -- A site that has not been collecting for a whole window has not dropped below anything.
      if crossed and a.comparator = 'below' then
        crossed := exists (select 1 from paddie.sessions where project_id = a.project_id and started_at < p_now - span);
      end if;

      insert into paddie_private.alert_state (alert_id) values (a.id) on conflict do nothing;
      select * into state from paddie_private.alert_state where alert_id = a.id for update;

      if crossed and not state.firing and (state.fired_at is null or state.fired_at <= p_now - span) then
        insert into paddie.notifications (project_id, alert_id, kind, channel, target, payload, created_at, next_attempt_at)
        values (a.project_id, a.id, 'alert', a.channel, a.target, jsonb_build_object(
          'type', 'alert', 'project', a.project_name, 'metric', a.metric, 'comparator', a.comparator,
          'threshold', a.threshold, 'value', found, 'period', a.period, 'at', p_now), p_now, p_now);
        update paddie_private.alert_state set firing = true, fired_at = p_now where alert_id = a.id;
      elsif not crossed and state.firing then
        update paddie_private.alert_state set firing = false where alert_id = a.id;
      end if;
    exception when others then
      raise warning 'paddie alert % was not evaluated: %', a.id, sqlerrm;
    end;
  end loop;
end
$$;

-- The columns and rows of a saved report over [p_from, p_to), whole days in the project's time zone.
create function paddie_private.report_table(
  p_project uuid, p_from timestamptz, p_to timestamptz, p_zone text, p_config jsonb
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  dimension text := coalesce(p_config ->> 'dimension', 'channel');
  filters jsonb := coalesce(p_config -> 'filters', '{}') - 'plan';
  columns text[];
  result jsonb;
begin
  select array_agg(m order by n) into columns
  from jsonb_array_elements_text(coalesce(p_config -> 'metrics', '["sessions"]')) with ordinality x (m, n)
  -- Goals and new visitors are only worked out for whole periods, not for each page, country and so on.
  where dimension = 'date' or m in ('users', 'sessions', 'pageviews', 'bounceRate', 'avgDuration', 'pagesPerSession');
  columns := coalesce(columns, array['sessions']);

  if dimension = 'date' then
    select jsonb_agg(jsonb_build_object('key', to_char(d, 'YYYY-MM-DD'), 'values',
      (select jsonb_agg(day.figures -> c order by n) from unnest(columns) with ordinality u (c, n))) order by d)
    into result
    from generate_series((p_from at time zone p_zone)::date, (p_to at time zone p_zone)::date - 1, interval '1 day') d
    cross join lateral (
      select paddie_private.metrics(p_project, d::timestamp at time zone p_zone,
        (d + interval '1 day')::timestamp at time zone p_zone, filters) as figures
    ) day;
  else
    select jsonb_agg(jsonb_build_object('key', r.key, 'values',
      (select jsonb_agg(r.figures -> c order by n) from unnest(columns) with ordinality u (c, n)))
      order by r.sessions desc, r.key)
    into result
    from (
      select key, sessions, jsonb_build_object(
        'users', users, 'sessions', sessions, 'pageviews', pageviews,
        'bounceRate', bounces::numeric / nullif(sessions, 0),
        'avgDuration', duration_ms / 1000.0 / nullif(sessions, 0),
        'pagesPerSession', pageviews::numeric / nullif(sessions, 0)) as figures
      from paddie.report(p_project, array[p_from], p_to, dimension, false, filters)
      order by sessions desc, key
      limit 25
    ) r;
  end if;

  return jsonb_build_object('columns', to_jsonb(columns), 'rows', coalesce(result, '[]'));
end
$$;

-- A report goes out from its hour on: daily for the day before, on Mondays for the week before,
-- on the 1st for the month before.
create function paddie_private.queue_reports(p_now timestamptz default now())
returns void
language plpgsql
set search_path = ''
as $$
declare
  r record;
  local timestamp;
  first_day date;
  today date;
begin
  for r in
    select rp.*, p.name as project_name, p.timezone, s.sent_for
    from paddie.reports rp
    join paddie.projects p on p.id = rp.project_id
    join paddie_private.report_state s on s.report_id = rp.id
    where rp.send_every is not null
  loop
    local := p_now at time zone r.timezone;
    today := local::date;
    continue when r.sent_for >= today or extract(hour from local) < r.send_hour
      or (r.send_every = 'week' and extract(isodow from local) <> 1)
      or (r.send_every = 'month' and extract(day from local) <> 1);
    begin
      first_day := case r.send_every when 'day' then today - 1 when 'week' then today - 7
        else (today - interval '1 month')::date end;
      insert into paddie.notifications (project_id, report_id, kind, channel, target, payload, created_at, next_attempt_at)
      values (r.project_id, r.id, 'report', r.channel, r.target, jsonb_build_object(
          'type', 'report', 'project', r.project_name, 'report', r.name, 'dimension', coalesce(r.config ->> 'dimension', 'channel'),
          'from', first_day, 'to', today - 1)
        || paddie_private.report_table(r.project_id, first_day::timestamp at time zone r.timezone,
          today::timestamp at time zone r.timezone, r.timezone, r.config), p_now, p_now);
      update paddie_private.report_state set sent_for = today where report_id = r.id;
    exception when others then
      raise warning 'paddie report % was not built: %', r.id, sqlerrm;
    end;
  end loop;
end
$$;

-- A schedule set after today's hour starts with the next one, not at once.
create function paddie_private.schedule_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  local timestamp;
begin
  if new.send_every is null then
    delete from paddie_private.report_state where report_id = new.id;
    return null;
  end if;
  select now() at time zone p.timezone into local from paddie.projects p where p.id = new.project_id;
  insert into paddie_private.report_state (report_id, sent_for)
  values (new.id, case when extract(hour from local) >= new.send_hour then local::date else local::date - 1 end)
  on conflict (report_id) do update set sent_for = excluded.sent_for;
  return null;
end
$$;

create trigger schedule_report after insert on paddie.reports
for each row execute function paddie_private.schedule_report();
-- Saving a report again without touching its schedule must not move it.
create trigger reschedule_report after update on paddie.reports
for each row when (old.send_every is distinct from new.send_every or old.send_hour <> new.send_hour)
execute function paddie_private.schedule_report();

-- An edited alert starts afresh.
create function paddie_private.reset_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from paddie_private.alert_state where alert_id = new.id;
  return null;
end
$$;

create trigger reset_alert after update on paddie.alerts
for each row when ((old.metric, old.comparator, old.threshold, old.period, old.enabled)
  is distinct from (new.metric, new.comparator, new.threshold, new.period, new.enabled))
execute function paddie_private.reset_alert();

-- Run every minute by pg_cron.
create function paddie_private.tick()
returns void
language plpgsql
set search_path = ''
as $$
declare
  url text;
begin
  perform paddie_private.evaluate_alerts();
  perform paddie_private.queue_reports();
  delete from paddie.notifications where created_at < now() - interval '90 days';

  select value into url from paddie_private.settings where key = 'notify_url';
  if url is not null and exists (select 1 from pg_extension where extname = 'pg_net')
    and exists (select 1 from paddie.notifications where sent_at is null and attempts < 5 and next_attempt_at <= now())
  then
    perform net.http_post(url := url, body := '{}'::jsonb, headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-paddie-secret', (select value from paddie_private.settings where key = 'notify_secret')));
  end if;
end
$$;

-- Hands out what is waiting. A delivery that is not reported back is tried again later, five times at most.
create function paddie.claim_notifications(p_secret text)
returns setof paddie.notifications
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is distinct from (select value from paddie_private.settings where key = 'notify_secret') then
    raise exception 'wrong secret' using errcode = 'insufficient_privilege';
  end if;
  return query
    update paddie.notifications n
    set attempts = n.attempts + 1, next_attempt_at = now() + (n.attempts + 1) * interval '5 minutes'
    where n.id in (
      select id from paddie.notifications
      where sent_at is null and attempts < 5 and next_attempt_at <= now()
      order by created_at limit 20 for update skip locked)
    returning n.*;
end
$$;

-- p_error is null when the delivery worked. A final failure is not tried again.
create function paddie.finish_notification(p_id uuid, p_error text default null, p_final boolean default false)
returns void
language sql
security definer
set search_path = ''
as $$
  update paddie.notifications
  set sent_at = case when p_error is null then now() end,
    error = left(p_error, 300),
    attempts = case when p_final then 5 else attempts end
  where id = p_id
$$;

revoke all on function
  paddie_private.metrics(uuid, timestamptz, timestamptz, jsonb),
  paddie_private.evaluate_alerts(timestamptz),
  paddie_private.report_table(uuid, timestamptz, timestamptz, text, jsonb),
  paddie_private.queue_reports(timestamptz),
  paddie_private.schedule_report(),
  paddie_private.reset_alert(),
  paddie_private.tick(),
  paddie.claim_notifications(text),
  paddie.finish_notification(uuid, text, boolean)
  from public;
grant execute on function paddie.claim_notifications(text), paddie.finish_notification(uuid, text, boolean)
  to service_role;

-- A project that has never scheduled anything has neither extension switched on yet. Both are
-- available on hosted Supabase and the local stack.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('paddie-notify', '* * * * *', 'select paddie_private.tick()');
    -- The reporting migration skipped this where pg_cron was not yet on. Scheduling by name again changes nothing.
    perform cron.schedule('paddie-rollup', '*/5 * * * *', 'select paddie_private.refresh_all()');
  end if;
end
$$;
