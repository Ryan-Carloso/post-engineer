-- The `videos` bucket is legacy: new media goes to R2 and the server only
-- reads (and removes) what is left there through the service role. Drop the
-- signed-in write policies from 014 so the browser cannot write to the bucket
-- directly, bypassing the app's size, type and plan checks, and cap the bucket
-- at the largest object the app itself accepts (200 MB,
-- MAX_VIDEO_UPLOAD_BYTES in shared/contracts/upload-types.ts) with the media
-- types the signed-upload flow has stored there. Service-role reads and
-- removals bypass RLS, so dropping these policies does not affect them, and
-- the owner select/delete policies from 014 stay in place.
alter table storage.buckets
  add column if not exists file_size_limit bigint,
  add column if not exists allowed_mime_types text[];

drop policy if exists "videos_insert_own" on storage.objects;
drop policy if exists "videos_update_own" on storage.objects;

update storage.buckets
set file_size_limit = 200 * 1024 * 1024,
    allowed_mime_types = array['video/mp4', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']
where id = 'videos';
