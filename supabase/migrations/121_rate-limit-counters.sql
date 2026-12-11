create table if not exists public.rate_limit_counters (
  key text primary key,
  count integer not null,
  window_ends_at timestamptz not null
);

create index if not exists rate_limit_counters_window_ends_at_idx
  on public.rate_limit_counters (window_ends_at);

alter table public.rate_limit_counters enable row level security;

do $$
begin
  revoke all on table public.rate_limit_counters from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.rate_limit_counters from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.rate_limit_counters from authenticated;
  end if;
end $$;

create or replace function public.hit_rate_limit(
  p_key text,
  p_window_ms integer,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window interval;
  v_count integer;
  v_ends timestamptz;
begin
  if p_key is null or length(p_key) = 0 or length(p_key) > 300 then
    raise exception 'rate limit key must be 1 to 300 characters';
  end if;
  if p_window_ms is null or p_window_ms <= 0 then
    raise exception 'rate limit window must be positive';
  end if;
  v_window := make_interval(secs => p_window_ms / 1000.0);

  insert into public.rate_limit_counters as c (key, count, window_ends_at)
  values (p_key, 1, p_now + v_window)
  on conflict (key) do update
    set count = case when c.window_ends_at <= p_now then 1 else c.count + 1 end,
        window_ends_at = case when c.window_ends_at <= p_now then p_now + v_window else c.window_ends_at end
  returning c.count, c.window_ends_at into v_count, v_ends;

  if v_count = 1 then
    delete from public.rate_limit_counters
    where key in (
      select r.key
      from public.rate_limit_counters r
      where r.window_ends_at <= p_now - interval '1 hour'
      order by r.window_ends_at
      limit 50
      for update skip locked
    );
  end if;

  return jsonb_build_object('count', v_count, 'windowEndsAt', v_ends);
end;
$$;

alter function public.hit_rate_limit(text, integer, timestamptz) set statement_timeout = '5s';

do $$
begin
  revoke execute on function public.hit_rate_limit(text, integer, timestamptz) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.hit_rate_limit(text, integer, timestamptz) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.hit_rate_limit(text, integer, timestamptz) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.hit_rate_limit(text, integer, timestamptz) to service_role;
  end if;
end $$;
