alter table public.scheduled_posts
  add column if not exists media_refs text[] not null default '{}';

update public.scheduled_posts
set media_refs = array[media_ref]
where media_ref is not null
  and media_refs = '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'scheduled_posts_media_refs_check') then
    alter table public.scheduled_posts
      add constraint scheduled_posts_media_refs_check
      check (
        cardinality(media_refs) <= 10
        and (cardinality(media_refs) = 0 or coalesce(media_refs[1] = media_ref, false))
      );
  end if;
end $$;

create or replace function public.sync_slot_media_refs()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    if new.media_ref is distinct from old.media_ref
      and not (new.media_refs is distinct from old.media_refs) then
      new.media_refs := case
        when new.media_ref is null then '{}'::text[]
        else array[new.media_ref]
      end;
      return new;
    end if;
    if new.media_refs is distinct from old.media_refs
      and not (new.media_ref is distinct from old.media_ref) then
      new.media_ref := case
        when cardinality(new.media_refs) = 0 then null
        else new.media_refs[1]
      end;
      return new;
    end if;
  end if;
  if new.media_ref is not null and cardinality(new.media_refs) = 0 then
    new.media_refs := array[new.media_ref];
  elsif new.media_ref is null and cardinality(new.media_refs) > 0 then
    new.media_ref := new.media_refs[1];
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_posts_sync_media_refs on public.scheduled_posts;
create trigger scheduled_posts_sync_media_refs
  before insert or update of media_ref, media_refs on public.scheduled_posts
  for each row execute function public.sync_slot_media_refs();

create or replace function public.reject_shared_upload_refs()
returns trigger
language plpgsql
as $$
begin
  if new.media_kind = 'upload' and new.status in ('pending', 'ready') and cardinality(new.media_refs) > 0 then
    perform pg_advisory_xact_lock(hashtext(locked_ref))
    from (select distinct unnest(new.media_refs) as locked_ref order by locked_ref) refs;
    if exists (
      select 1
      from public.scheduled_posts other
      where other.id <> new.id
        and other.media_kind = 'upload'
        and other.status in ('pending', 'ready')
        and other.media_refs && new.media_refs
    ) then
      raise exception using
        errcode = 'unique_violation',
        message = 'duplicate key value violates unique constraint "scheduled_posts_upload_media_ref_key"',
        detail = 'A live slot already references one of these uploads.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_posts_upload_refs_unique on public.scheduled_posts;
create trigger scheduled_posts_upload_refs_unique
  before insert or update of media_ref, media_refs, media_kind, status on public.scheduled_posts
  for each row execute function public.reject_shared_upload_refs();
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
  v_not_before timestamptz;
  v_refs text[];
  v_parked boolean;
begin
  select status, coalesce(publish_outcomes, '[]'::jsonb), media_expires_at, media_kind, media_ref, thumbnail_upload_id, publish_not_before,
    case when cardinality(media_refs) > 0 then media_refs else array[media_ref] end
  into v_status, v_outcomes, v_expires, v_kind, v_ref, v_thumbnail, v_not_before, v_refs
  from public.scheduled_posts
  where id = p_slot_id and user_id = p_user_id
  for update;

  if not found then
    return 'not_found';
  end if;

  if jsonb_typeof(v_outcomes) <> 'array' then
    v_outcomes := '[]'::jsonb;
  end if;

  v_parked := v_status = 'publishing'
    and v_not_before is not null
    and v_not_before > p_now + interval '30 minutes'
    and exists (select 1 from jsonb_array_elements(v_outcomes) o where o ->> 'status' = 'retrying')
    and not exists (
      select 1 from jsonb_array_elements(v_outcomes) o
      where o ->> 'status' not in ('published', 'retrying')
        or (
          o ->> 'status' = 'retrying'
          and (
            o ->> 'retryAt' is null
            or o ->> 'retryAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'
            or (case
              when o ->> 'retryAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'
              then (o ->> 'retryAt')::timestamptz
              else p_now
            end) <= p_now
          )
        )
    );

  if not (
    v_status = 'failed'
    or v_parked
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
    perform 1
    from public.video_uploads
    where id::text = any (v_refs)
      and user_id = p_user_id
      and status in ('consumed', 'ready')
    having count(*) = cardinality(v_refs);
    if not found then
      return 'media_expired';
    end if;
    update public.video_uploads
    set status = 'ready', consumed_at = null
    where id::text = any (v_refs)
      and user_id = p_user_id
      and status in ('consumed', 'ready');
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
