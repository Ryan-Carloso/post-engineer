alter table public.scheduled_posts
  add column if not exists video_type text not null default 'hook_lipsync';

update public.scheduled_posts sp
  set video_type = case
    when sp.faceless then 'faceless'
    when sp.full_lipsync then 'full_lipsync'
    when exists (
      select 1
      from public.schedules s
      join public.personas p on p.id = s.persona_id
      where s.id = sp.schedule_id
        and (p.photo_path is not null or p.avatar_url is not null)
    ) then 'hook_lipsync'
    else 'faceless'
  end;

alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_video_type_check;

alter table public.scheduled_posts
  add constraint scheduled_posts_video_type_check
  check (video_type in ('full_lipsync', 'hook_lipsync', 'faceless')) not valid;

alter table public.scheduled_posts
  validate constraint scheduled_posts_video_type_check;
