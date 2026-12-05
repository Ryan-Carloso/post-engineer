alter table public.personas
  add column if not exists video_layout text;

alter table public.schedules
  add column if not exists post_video_layout text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'personas_video_layout_check'
  ) then
    alter table public.personas
      add constraint personas_video_layout_check
      check (video_layout is null or video_layout in ('standard', 'react'));
  end if;
end $$;