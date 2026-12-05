alter table public.scheduled_posts
  add column if not exists full_lipsync boolean not null default false;
