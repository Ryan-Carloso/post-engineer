alter table public.video_generations
  add column if not exists params jsonb,
  add column if not exists publish_mode text not null default 'asap',
  add column if not exists scheduled_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'video_generations_publish_mode_check'
  ) then
    alter table public.video_generations
      add constraint video_generations_publish_mode_check
      check (publish_mode in ('asap', 'scheduled'));
  end if;
end $$;

create index if not exists video_generations_redispatch_idx
  on public.video_generations (engine_task_id)
  where params is not null;
