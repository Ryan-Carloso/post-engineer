create table if not exists public.scheduled_post_progress_history (
  id uuid not null default gen_random_uuid() primary key,
  post_id uuid not null,
  user_id uuid not null,
  progress integer not null,
  stage text,
  recorded_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fk_progress_history_post'
  ) then
    alter table public.scheduled_post_progress_history
      add constraint fk_progress_history_post
      foreign key (post_id) references public.scheduled_posts (id)
      on delete cascade;
  end if;
end $$;

create index if not exists scheduled_post_progress_history_post_id_idx
  on public.scheduled_post_progress_history (post_id, recorded_at desc);

alter table public.scheduled_post_progress_history enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'scheduled_post_progress_history'
      and policyname = 'progress_history_owner_all'
  ) then
    create policy "progress_history_owner_all"
      on public.scheduled_post_progress_history
      for all
      using (
        auth.uid() = user_id
        and exists (
          select 1 from public.scheduled_posts p
          where p.id = scheduled_post_progress_history.post_id
            and p.user_id = auth.uid()
        )
      )
      with check (
        auth.uid() = user_id
        and exists (
          select 1 from public.scheduled_posts p
          where p.id = scheduled_post_progress_history.post_id
            and p.user_id = auth.uid()
        )
      );
  end if;
end $$;
