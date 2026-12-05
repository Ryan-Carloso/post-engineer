alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_video_type_check;

update public.scheduled_posts
  set video_type = 'voiceover'
  where video_type = 'faceless';

alter table public.scheduled_posts
  add constraint scheduled_posts_video_type_check
  check (video_type in ('full_lipsync', 'hook_lipsync', 'voiceover')) not valid;

alter table public.scheduled_posts
  validate constraint scheduled_posts_video_type_check;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'scheduled_posts'
      and column_name = 'faceless'
  ) then
    alter table public.scheduled_posts rename column faceless to voiceover;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'scheduled_posts'
      and column_name = 'faceless_material'
  ) then
    alter table public.scheduled_posts
      rename column faceless_material to voiceover_material;
  end if;

  if exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_faceless_material_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      rename constraint scheduled_posts_faceless_material_check
      to scheduled_posts_voiceover_material_check;
  end if;
end $$;
