alter table public.scheduled_posts
  add column if not exists publish_outcomes jsonb not null default '[]'::jsonb;
