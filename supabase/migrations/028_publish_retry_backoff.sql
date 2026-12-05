alter table public.scheduled_posts
  add column if not exists publish_not_before timestamptz;

create index if not exists scheduled_posts_publish_not_before_idx
  on public.scheduled_posts (publish_not_before);
