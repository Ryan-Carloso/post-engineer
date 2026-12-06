alter table public.video_uploads
  drop constraint if exists video_uploads_declared_content_type_check;
alter table public.video_uploads
  add constraint video_uploads_declared_content_type_check
    check (declared_content_type is null or declared_content_type in ('video/mp4', 'video/quicktime', 'image/jpeg', 'image/png'));

alter table public.video_uploads
  drop constraint if exists video_uploads_detected_content_type_check;
alter table public.video_uploads
  add constraint video_uploads_detected_content_type_check
    check (detected_content_type is null or detected_content_type in ('video/mp4', 'video/quicktime', 'image/jpeg', 'image/png'));
