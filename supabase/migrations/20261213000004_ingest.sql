-- One call per batch from the paddie-ingest function: check the key and origin, rate limit, then record.

create table paddie.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count integer not null,
  primary key (bucket, window_start)
);
alter table paddie.rate_limits enable row level security;
revoke all on table paddie.rate_limits from anon, authenticated;
grant all on table paddie.rate_limits to service_role;

-- Adds to this minute's count and says whether the bucket has gone over.
create function paddie_private.over_limit(p_bucket text, p_add integer, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  total integer;
begin
  insert into paddie.rate_limits as r (bucket, window_start, count)
  values (p_bucket, date_trunc('minute', now()), p_add)
  on conflict (bucket, window_start) do update set count = r.count + excluded.count
  returning r.count into total;

  -- Old windows are swept now and then, so no scheduled job is needed.
  if random() < 0.01 then
    delete from paddie.rate_limits where window_start < now() - interval '5 minutes';
  end if;
  return total > p_max;
end
$$;
revoke all on function paddie_private.over_limit(text, integer, integer) from public;

-- The events have already been validated and cleaned by the edge function.
create function paddie.ingest(p_key text, p_origin text, p_session text, p_visitor text, p_client jsonb, p_events jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_session uuid;
  v_count integer := jsonb_array_length(p_events);
  e jsonb;
  v_at timestamptz;
  v_view boolean;
begin
  select k.project_id into v_project
  from paddie.project_keys k
  join paddie.projects p on p.id = k.project_id
  where k.write_key = p_key
    and k.revoked_at is null
    and lower(p_origin) in (select lower(rtrim(o, '/')) from unnest(p.allowed_origins) o);

  if v_project is null then
    return 'forbidden';
  end if;

  if paddie_private.over_limit('key:' || p_key, v_count, 6000)
     or paddie_private.over_limit('session:' || v_project || ':' || p_session, v_count, 300) then
    return 'limited';
  end if;

  for e in select value from jsonb_array_elements(p_events) loop
    v_at := (e ->> 'at')::timestamptz;
    v_view := e ->> 'type' = 'pageview';

    insert into paddie.sessions as s (
      project_id, session_key, visitor_id, started_at, last_seen_at, duration_ms, entry_path, exit_path,
      country, device_type, browser, os, screen, language, referrer_host,
      utm_source, utm_medium, utm_campaign, utm_term, utm_content
    ) values (
      v_project, p_session, p_visitor, v_at, v_at, coalesce((e ->> 'delta')::integer, 0),
      case when v_view then e ->> 'path' end, case when v_view then e ->> 'path' end,
      p_client ->> 'country', p_client ->> 'device', p_client ->> 'browser', p_client ->> 'os',
      p_client ->> 'screen', p_client ->> 'language', e ->> 'referrer_host',
      e ->> 'utm_source', e ->> 'utm_medium', e ->> 'utm_campaign', e ->> 'utm_term', e ->> 'utm_content'
    )
    on conflict (project_id, session_key) do update set
      started_at = least(s.started_at, excluded.started_at),
      last_seen_at = greatest(s.last_seen_at, excluded.last_seen_at),
      duration_ms = least(s.duration_ms::bigint + excluded.duration_ms, 2147483647),
      -- A second page view ends the bounce.
      is_bounce = s.is_bounce and not (s.entry_path is not null and excluded.entry_path is not null),
      entry_path = coalesce(s.entry_path, excluded.entry_path),
      exit_path = coalesce(excluded.exit_path, s.exit_path),
      referrer_host = coalesce(s.referrer_host, excluded.referrer_host),
      utm_source = coalesce(s.utm_source, excluded.utm_source),
      utm_medium = coalesce(s.utm_medium, excluded.utm_medium),
      utm_campaign = coalesce(s.utm_campaign, excluded.utm_campaign),
      utm_term = coalesce(s.utm_term, excluded.utm_term),
      utm_content = coalesce(s.utm_content, excluded.utm_content)
    returning s.id into v_session;

    insert into paddie.events (project_id, session_id, type, name, path, title, referrer, properties, created_at)
    values (v_project, v_session, e ->> 'type', e ->> 'name', e ->> 'path', e ->> 'title', e ->> 'referrer',
            coalesce(e -> 'properties', '{}'::jsonb), v_at);
  end loop;

  return 'ok';
end
$$;

-- Only the edge function, which uses the secret key, may call it.
revoke all on function paddie.ingest(text, text, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function paddie.ingest(text, text, text, text, jsonb, jsonb) to service_role;
