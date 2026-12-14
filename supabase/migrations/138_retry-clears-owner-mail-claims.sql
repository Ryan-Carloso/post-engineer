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
        select coalesce(jsonb_agg(o - 'dayRetryUsed'), '[]'::jsonb)
        from jsonb_array_elements(v_outcomes) o
        where o ->> 'status' = 'published'
      )
  where id = p_slot_id;

  delete from public.owner_alert_notices
  where user_id = p_user_id
    and (
      dedup_key = 'publish:' || p_slot_id::text
      or dedup_key like 'publish:' || p_slot_id::text || ':%'
      or dedup_key = 'publish-retry:' || p_slot_id::text
      or dedup_key = 'publish-partial:' || p_slot_id::text
    );

  return 'ok';
end;
$$;

do $$
begin
  revoke execute on function public.retry_failed_slot(uuid, uuid, timestamptz) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.retry_failed_slot(uuid, uuid, timestamptz) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.retry_failed_slot(uuid, uuid, timestamptz) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.retry_failed_slot(uuid, uuid, timestamptz) to service_role;
  end if;
end $$;
