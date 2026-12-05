alter table public.scheduled_posts
  add column if not exists faceless boolean not null default false;

alter table public.personas
  drop column if exists face_mix_percent;