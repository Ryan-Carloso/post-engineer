alter table public.scheduled_posts
  add column if not exists title text;
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'scheduled_posts'
      and column_name = 'topic'
  ) then
    update public.scheduled_posts
      set title = topic
      where title is null and topic is not null;
    execute 'alter table public.scheduled_posts drop column topic';
  end if;
end $$;
