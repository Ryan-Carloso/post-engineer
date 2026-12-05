alter table public.scheduled_posts
  add column if not exists first_comment text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_first_comment_length_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_first_comment_length_check
      check (first_comment is null or char_length(first_comment) between 1 and 1000);
  end if;
end $$;
