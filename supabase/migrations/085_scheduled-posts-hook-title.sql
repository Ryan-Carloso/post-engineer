alter table public.scheduled_posts
  add column if not exists hook_title text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_hook_title_length_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_hook_title_length_check
      check (hook_title is null or char_length(hook_title) between 1 and 60);
  end if;
end $$;
