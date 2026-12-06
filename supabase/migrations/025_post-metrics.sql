create table if not exists public.post_metrics (
  id uuid not null default gen_random_uuid() primary key,
  post_id uuid not null references public.scheduled_posts(id) on delete cascade,
  user_id uuid not null,
  provider text not null check (provider in ('youtube', 'instagram', 'bluesky', 'linkedin')),
  account_id text not null,
  external_id text not null,
  metrics_window text not null check (metrics_window in ('24h', '7d')),
  views bigint,
  likes bigint,
  comments bigint,
  saves bigint,
  collected_at timestamptz not null default now(),
  unique (post_id, provider, external_id, metrics_window)
);

create index if not exists post_metrics_user_id_idx
  on public.post_metrics (user_id, collected_at desc);

alter table public.post_metrics enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_metrics'
      and policyname = 'post_metrics_select_own'
  ) then
    create policy post_metrics_select_own on public.post_metrics
      for select using (auth.uid() = user_id);
  end if;
end $$;

create table if not exists public.post_metrics_done (
  post_id uuid not null references public.scheduled_posts(id) on delete cascade,
  metrics_window text not null check (metrics_window in ('24h', '7d')),
  done_at timestamptz not null default now(),
  primary key (post_id, metrics_window)
);

alter table public.post_metrics_done enable row level security;

create or replace function public.find_post_metrics_due(p_now timestamptz, p_limit integer)
returns table (
  post_id uuid,
  user_id uuid,
  task_id text,
  published_at timestamptz,
  metrics_window text,
  collected_keys text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with windows(metrics_window, start_hours) as (
    values ('24h', 24), ('7d', 168)
  ),
  due as (
    select sp.id, sp.user_id, sp.task_id, sp.published_at, w.metrics_window
    from public.scheduled_posts sp
    join windows w
      on sp.published_at <= p_now - make_interval(hours => w.start_hours)
     and sp.published_at > p_now - make_interval(hours => w.start_hours + 24)
    where sp.status = 'published'
      and sp.task_id is not null
      and not exists (
        select 1 from public.post_metrics_done pmd
        where pmd.post_id = sp.id and pmd.metrics_window = w.metrics_window
      )
  )
  select
    d.id,
    d.user_id,
    d.task_id,
    d.published_at,
    d.metrics_window,
    coalesce(
      (
        select array_agg(pm.provider || ':' || pm.external_id)
        from public.post_metrics pm
        where pm.post_id = d.id and pm.metrics_window = d.metrics_window
      ),
      '{}'
    )
  from due d
  order by
    exists (
      select 1 from public.post_metrics pm
      where pm.post_id = d.id and pm.metrics_window = d.metrics_window
    ),
    d.published_at
  limit p_limit;
$$;

do $$
begin
  revoke execute on function public.find_post_metrics_due(timestamptz, integer) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.find_post_metrics_due(timestamptz, integer) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.find_post_metrics_due(timestamptz, integer) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.find_post_metrics_due(timestamptz, integer) to service_role;
  end if;
end $$;

create or replace function public.schedule_post_metrics()
returns boolean
language plpgsql
as $$
declare
  base_url text := current_setting('app.cron_base_url', true);
  cron_secret text := current_setting('app.cron_secret', true);
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'post-metrics: pg_cron/pg_net not available; hourly schedule skipped';
    return false;
  end if;
  if base_url is null or base_url = '' or cron_secret is null or cron_secret = '' then
    raise notice 'post-metrics: app.cron_base_url/app.cron_secret not set; hourly schedule skipped';
    return false;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    create extension pg_cron;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    create extension pg_net;
  end if;
  if exists (select 1 from cron.job where jobname = 'post-metrics-hourly') then
    perform cron.unschedule('post-metrics-hourly');
  end if;
  perform cron.schedule(
    'post-metrics-hourly',
    '17 * * * *',
    format(
      'select net.http_post(url := %L, headers := %L::jsonb, body := %L::jsonb)',
      base_url || '/api/cron/post-metrics',
      jsonb_build_object(
        'Authorization', 'Bearer ' || cron_secret,
        'Content-Type', 'application/json'
      )::text,
      '{}'
    )
  );
  raise notice 'post-metrics: hourly pg_cron job scheduled';
  return true;
end;
$$;

do $$
begin
  perform public.schedule_post_metrics();
end $$;
