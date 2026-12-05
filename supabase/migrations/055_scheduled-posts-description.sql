alter table public.scheduled_posts
  add column if not exists description text;

update public.scheduled_posts
  set description = title
  where description is null;
