create table if not exists public.post_metrics_daily (
  id uuid not null default gen_random_uuid() primary key,
  post_id uuid not null,
  user_id uuid not null,
  provider text not null check (provider in ('youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'facebook', 'pinterest', '3speak', 'rumble', 'fanvue', 'telegram')),
  external_id text not null,
  snapshot_date date not null,
  views bigint,
  likes bigint,
  comments bigint,
  saves bigint,
  collected_at timestamptz not null default now(),
  unique (post_id, provider, external_id, snapshot_date)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.post_metrics_daily'::regclass
      and conname = 'post_metrics_daily_post_id_fkey'
  ) then
    alter table public.post_metrics_daily
      add constraint post_metrics_daily_post_id_fkey
      foreign key (post_id) references public.scheduled_posts(id) on delete cascade;
  end if;
end $$;

create index if not exists post_metrics_daily_user_date_idx
  on public.post_metrics_daily (user_id, snapshot_date desc);

create index if not exists post_metrics_daily_video_date_idx
  on public.post_metrics_daily (post_id, provider, external_id, snapshot_date desc);

alter table public.post_metrics_daily enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_metrics_daily'
      and policyname = 'post_metrics_daily_select_own'
  ) then
    create policy post_metrics_daily_select_own on public.post_metrics_daily
      for select using (auth.uid() = user_id);
  end if;
end $$;

create table if not exists public.post_metrics_daily_attempts (
  post_id uuid not null,
  snapshot_date date not null,
  attempted_at timestamptz not null default now(),
  primary key (post_id, snapshot_date)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.post_metrics_daily_attempts'::regclass
      and conname = 'post_metrics_daily_attempts_post_id_fkey'
  ) then
    alter table public.post_metrics_daily_attempts
      add constraint post_metrics_daily_attempts_post_id_fkey
      foreign key (post_id) references public.scheduled_posts(id) on delete cascade;
  end if;
end $$;

alter table public.post_metrics_daily_attempts enable row level security;

drop function if exists public.find_post_metrics_daily_due(timestamptz, integer);

create or replace function public.find_post_metrics_daily_due(p_now timestamptz, p_limit integer)
returns table (
  post_id uuid,
  user_id uuid,
  task_id text,
  published_at timestamptz,
  collected_keys text[]
)
language sql
stable
security definer
set search_path = public
as $$
  select
    sp.id,
    sp.user_id,
    sp.task_id,
    sp.published_at,
    coalesce(
      (
        select array_agg(pmd.provider || ':' || pmd.external_id)
        from public.post_metrics_daily pmd
        where pmd.post_id = sp.id
          and pmd.snapshot_date = (p_now at time zone 'UTC')::date
      ),
      '{}'
    )
  from public.scheduled_posts sp
  where sp.status = 'published'
    and sp.task_id is not null
    and sp.published_at > p_now - interval '28 days'
    and sp.published_at <= p_now
    and not exists (
      select 1 from public.post_metrics_daily_attempts pda
      where pda.post_id = sp.id
        and pda.snapshot_date = (p_now at time zone 'UTC')::date
    )
  order by
    (select max(pmd.collected_at) from public.post_metrics_daily pmd where pmd.post_id = sp.id) asc nulls first,
    sp.published_at asc,
    sp.id asc
  limit p_limit;
$$;

do $$
begin
  revoke execute on function public.find_post_metrics_daily_due(timestamptz, integer) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.find_post_metrics_daily_due(timestamptz, integer) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.find_post_metrics_daily_due(timestamptz, integer) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.find_post_metrics_daily_due(timestamptz, integer) to service_role;
  end if;
end $$;
