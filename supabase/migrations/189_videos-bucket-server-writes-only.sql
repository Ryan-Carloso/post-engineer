alter table storage.buckets
  add column if not exists file_size_limit bigint,
  add column if not exists allowed_mime_types text[];

drop policy if exists "videos_insert_own" on storage.objects;
drop policy if exists "videos_update_own" on storage.objects;

update storage.buckets
set file_size_limit = 200 * 1024 * 1024,
    allowed_mime_types = array['video/mp4', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']
where id = 'videos';
