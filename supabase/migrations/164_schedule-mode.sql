alter table public.scheduled_posts
  add column if not exists schedule_mode text not null default 'native';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_schedule_mode_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_schedule_mode_check
      check (schedule_mode in ('native', 'site'));
  end if;
end $$;
