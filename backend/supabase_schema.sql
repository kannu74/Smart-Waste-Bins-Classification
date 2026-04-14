-- Supabase schema for smart waste analytics
-- Run this script in Supabase SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.waste_logs (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  confidence double precision not null,
  timestamp timestamptz not null default now(),
  bin_id text not null default 'bin-001'
);

create table if not exists public.bin_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in ('emptied')),
  timestamp timestamptz not null default now(),
  bin_id text not null default 'bin-001'
);

create table if not exists public.bin_status (
  bin_id text primary key,
  current_count integer not null default 0,
  last_updated timestamptz not null default now()
);

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_waste_logs_bin_timestamp
  on public.waste_logs (bin_id, timestamp);

create index if not exists idx_waste_logs_type
  on public.waste_logs (type);

create index if not exists idx_bin_events_bin_timestamp
  on public.bin_events (bin_id, timestamp);

create index if not exists idx_app_users_email
  on public.app_users (email);

create or replace function public.execute_readonly_sql(query_text text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cleaned text;
  payload jsonb;
begin
  cleaned := lower(trim(query_text));

  if cleaned is null or cleaned = '' then
    raise exception 'Empty SQL query';
  end if;

  if cleaned !~ '^select\s' then
    raise exception 'Only SELECT queries are allowed';
  end if;

  if cleaned ~ ';' then
    raise exception 'Multiple statements are not allowed';
  end if;

  if cleaned ~ '\m(insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|copy|call|execute|comment|vacuum|analyze)\M' then
    raise exception 'Write or admin SQL is not allowed';
  end if;

  execute format(
    'select coalesce(jsonb_agg(row_to_json(x)), ''[]''::jsonb) from (%s) as x',
    query_text
  ) into payload;

  return coalesce(payload, '[]'::jsonb);
end;
$$;

grant execute on function public.execute_readonly_sql(text) to anon, authenticated, service_role;

-- Optional useful view: current bin fill computed from logs since last empty.
create or replace view public.v_bin_fill as
with last_empty as (
  select
    bin_id,
    max(timestamp) as last_emptied_at
  from public.bin_events
  where event_type = 'emptied'
  group by bin_id
)
select
  wl.bin_id,
  count(*)::int as current_fill,
  max(wl.timestamp) as last_item_timestamp
from public.waste_logs wl
left join last_empty le
  on wl.bin_id = le.bin_id
where le.last_emptied_at is null or wl.timestamp > le.last_emptied_at
group by wl.bin_id;
