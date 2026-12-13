alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_pipeline_status_check;

drop index if exists public.scheduled_posts_pipeline_status_idx;

alter table public.scheduled_posts
  drop column if exists pipeline_status;

alter table public.scheduled_posts
  drop column if exists pipeline_error;
