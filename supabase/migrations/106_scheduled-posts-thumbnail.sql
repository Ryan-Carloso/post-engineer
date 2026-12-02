-- YouTube custom thumbnails on scheduled and pipeline posts.
-- thumbnail_upload_id points at a ready JPEG or PNG row of video_uploads that
-- the publisher sends to YouTube (thumbnails.set) after the video is
-- inserted. NULL means the post has no custom thumbnail. It is not a foreign
-- key, like media_ref: the video-upload sweep deletes expired upload rows and
-- keeps the ones a live slot references. Idempotent.

alter table public.scheduled_posts
  add column if not exists thumbnail_upload_id uuid;

-- A thumbnail follows the media rules of the video it dresses. It is single
-- use: one live slot per thumbnail upload (the route answers 409, this index
-- is the race-proof backstop). When a post ends failed or partly failed,
-- retain_slot_media reopens the thumbnail upload and aligns its expiry with
-- the kept video, so the retry sends the same thumbnail. retry_failed_slot
-- reopens it too; a thumbnail that is already gone never blocks the retry,
-- the video then goes out without it and the account carries a
-- THUMBNAIL_FAILED warning.

create unique index if not exists scheduled_posts_thumbnail_upload_key
  on public.scheduled_posts (thumbnail_upload_id)
  where thumbnail_upload_id is not null and status in ('pending', 'ready', 'awaiting_approval');

create or replace function public.retain_slot_media(
  p_slot_id uuid,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_ref text;
  v_user uuid;
  v_thumbnail uuid;
begin
  update public.scheduled_posts
  set media_expires_at = p_expires_at
  where id = p_slot_id
  returning media_kind, media_ref, user_id, thumbnail_upload_id into v_kind, v_ref, v_user, v_thumbnail;

  if v_kind = 'upload' and v_ref is not null then
    update public.video_uploads
    set status = 'ready', consumed_at = null, expires_at = p_expires_at
    where id::text = v_ref
      and user_id = v_user
      and status in ('consumed', 'ready');
  end if;

  if v_thumbnail is not null then
    update public.video_uploads
    set status = 'ready', consumed_at = null, expires_at = p_expires_at
    where id = v_thumbnail
      and user_id = v_user
      and status in ('consumed', 'ready');
  end if;
end;
$$;

create or replace function public.retry_failed_slot(
  p_slot_id uuid,
  p_user_id uuid,
  p_now timestamptz
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_outcomes jsonb;
  v_expires timestamptz;
  v_kind text;
  v_ref text;
  v_thumbnail uuid;
  v_reopened int;
begin
  select status, coalesce(publish_outcomes, '[]'::jsonb), media_expires_at, media_kind, media_ref, thumbnail_upload_id
  into v_status, v_outcomes, v_expires, v_kind, v_ref, v_thumbnail
  from public.scheduled_posts
  where id = p_slot_id and user_id = p_user_id
  for update;

  if not found then
    return 'not_found';
  end if;

  if jsonb_typeof(v_outcomes) <> 'array' then
    v_outcomes := '[]'::jsonb;
  end if;

  if not (
    v_status = 'failed'
    or (
      v_status = 'published'
      and exists (select 1 from jsonb_array_elements(v_outcomes) o where o ->> 'status' = 'failed')
    )
  ) then
    return 'not_retryable';
  end if;

  if v_expires is null or v_expires <= p_now or v_kind not in ('upload', 'image') or v_ref is null then
    return 'media_expired';
  end if;

  -- Images have no upload record to reopen: the slot row above is already
  -- locked for this user, and media_ref lives under scheduled-media/{user_id}/.
  if v_kind = 'upload' then
    update public.video_uploads
    set status = 'ready', consumed_at = null
    where id::text = v_ref
      and user_id = p_user_id
      and status in ('consumed', 'ready');
    get diagnostics v_reopened = row_count;
    if v_reopened = 0 then
      return 'media_expired';
    end if;
  end if;

  if v_thumbnail is not null then
    update public.video_uploads
    set status = 'ready', consumed_at = null
    where id = v_thumbnail
      and user_id = p_user_id
      and status in ('consumed', 'ready');
  end if;

  update public.scheduled_posts
  set status = 'ready',
      error = null,
      publish_not_before = p_now,
      publish_attempts = 0,
      media_claimed_at = null,
      media_expires_at = null,
      publish_outcomes = (
        select coalesce(jsonb_agg(o), '[]'::jsonb)
        from jsonb_array_elements(v_outcomes) o
        where o ->> 'status' = 'published'
      )
  where id = p_slot_id;

  return 'ok';
end;
$$;

do $$
begin
  revoke execute on function public.retain_slot_media(uuid, timestamptz) from public;
  revoke execute on function public.retry_failed_slot(uuid, uuid, timestamptz) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.retain_slot_media(uuid, timestamptz) from anon;
    revoke execute on function public.retry_failed_slot(uuid, uuid, timestamptz) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.retain_slot_media(uuid, timestamptz) from authenticated;
    revoke execute on function public.retry_failed_slot(uuid, uuid, timestamptz) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.retain_slot_media(uuid, timestamptz) to service_role;
    grant execute on function public.retry_failed_slot(uuid, uuid, timestamptz) to service_role;
  end if;
end $$;
