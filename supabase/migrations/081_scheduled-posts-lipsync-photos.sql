alter table public.scheduled_posts
  add column if not exists lipsync_photos jsonb;
