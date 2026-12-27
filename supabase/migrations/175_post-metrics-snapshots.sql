create table if not exists public.post_metrics_snapshots (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.scheduled_posts(id) on delete cascade,
  user_id uuid not null,
  provider text not null,
  account_id text not null,
  external_id text not null,
  day date not null,
  views bigint,
  likes bigint,
  comments bigint,
  saves bigint,
  unique (post_id, provider, external_id, day)
);

create index if not exists post_metrics_snapshots_user_idx
  on public.post_metrics_snapshots (user_id, day desc);

alter table public.post_metrics_snapshots enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_metrics_snapshots'
      and policyname = 'post_metrics_snapshots_select_own'
  ) then
    create policy post_metrics_snapshots_select_own on public.post_metrics_snapshots
      for select using (auth.uid() = user_id);
  end if;
end $$;
