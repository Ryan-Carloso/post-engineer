alter table public.post_metrics_latest
  add column if not exists last_attempt_at timestamptz,
  add column if not exists last_attempt_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.post_metrics_latest'::regclass
      and conname = 'post_metrics_latest_last_attempt_reason_check'
  ) then
    alter table public.post_metrics_latest
      add constraint post_metrics_latest_last_attempt_reason_check
      check (last_attempt_reason is null or last_attempt_reason in (
        'not_reported', 'no_counters', 'pending', 'token_dead', 'account_gone',
        'media_gone', 'insights_unavailable', 'transient', 'unresolved_target'
      ));
  end if;
end $$;

create table if not exists public.metrics_daily_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider text not null,
  run_at timestamptz not null,
  expected integer not null,
  read_counters integer not null,
  views_reported integer not null,
  views_zero integer not null,
  failed_by_reason jsonb not null default '{}'::jsonb,
  unresolved integer not null,
  truncated integer not null,
  duration_ms integer not null
);

create index if not exists metrics_daily_summaries_user_run_idx
  on public.metrics_daily_summaries (user_id, run_at desc);

alter table public.metrics_daily_summaries enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'metrics_daily_summaries'
      and policyname = 'metrics_daily_summaries_select_own'
  ) then
    create policy metrics_daily_summaries_select_own on public.metrics_daily_summaries
      for select using (auth.uid() = user_id);
  end if;
end $$;

drop policy if exists metrics_daily_summaries_require_active_session on public.metrics_daily_summaries;
create policy metrics_daily_summaries_require_active_session on public.metrics_daily_summaries
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));
