alter table public.scheduled_posts
  add column if not exists media_kind text,
  add column if not exists media_ref text,
  add column if not exists media_content_type text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'scheduled_posts_media_kind_check') then
    alter table public.scheduled_posts
      add constraint scheduled_posts_media_kind_check
      check (media_kind is null or media_kind in ('upload', 'image'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'scheduled_posts_media_ref_check') then
    alter table public.scheduled_posts
      add constraint scheduled_posts_media_ref_check
      check (media_kind is null or media_ref is not null);
  end if;
end $$;
