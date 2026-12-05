alter table public.scheduled_posts
  add column if not exists publish_attempts integer not null default 0;
