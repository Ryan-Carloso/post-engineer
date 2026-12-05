alter table public.scheduled_posts
  add column if not exists segments jsonb;
