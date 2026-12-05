create index if not exists scheduled_posts_status_slot_at_idx
  on public.scheduled_posts (status, slot_at);
create index if not exists scheduled_posts_status_published_at_idx
  on public.scheduled_posts (status, published_at);
