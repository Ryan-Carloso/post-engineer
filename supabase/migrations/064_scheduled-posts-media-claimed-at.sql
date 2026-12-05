alter table public.scheduled_posts
  add column if not exists media_claimed_at timestamptz;
