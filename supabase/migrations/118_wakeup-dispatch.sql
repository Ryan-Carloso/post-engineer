alter table public.scheduled_posts
  add column if not exists dispatch_at timestamptz,
  add column if not exists dispatch_version bigint not null default 0,
  add column if not exists dispatch_set_at timestamptz,
  add column if not exists dispatch_hops integer not null default 0;

alter table public.user_profiles
  add column if not exists activity_hook_at timestamptz;

create index if not exists scheduled_posts_status_dispatch_at_idx
  on public.scheduled_posts (status, dispatch_at);

create index if not exists scheduled_posts_user_dispatch_idx
  on public.scheduled_posts (user_id, status, dispatch_at)
  where status in ('ready', 'publishing');

create or replace function public.scheduled_posts_set_dispatch()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_at timestamptz;
begin
  v_at := case
    when new.status in ('ready', 'publishing') then greatest(new.slot_at, coalesce(new.publish_not_before, new.slot_at))
    else null
  end;
  if tg_op = 'INSERT'
    or v_at is distinct from old.dispatch_at
    or new.status is distinct from old.status then
    new.dispatch_at := v_at;
    new.dispatch_version := case when tg_op = 'INSERT' then 1 else old.dispatch_version + 1 end;
    new.dispatch_set_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_posts_set_dispatch on public.scheduled_posts;
create trigger scheduled_posts_set_dispatch
  before insert or update of status, slot_at, publish_not_before on public.scheduled_posts
  for each row execute function public.scheduled_posts_set_dispatch();

update public.scheduled_posts
set dispatch_at = greatest(slot_at, coalesce(publish_not_before, slot_at)),
    dispatch_version = dispatch_version + 1,
    dispatch_set_at = null
where status in ('ready', 'publishing')
  and dispatch_at is null;

create or replace function public.claim_publish_slot(
  p_slot_id uuid,
  p_version bigint,
  p_now timestamptz,
  p_lease interval
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.scheduled_posts%rowtype;
  v_access_until timestamptz;
  v_slot jsonb;
begin
  select sp.* into v_row
  from public.scheduled_posts sp
  where sp.id = p_slot_id
  for update of sp skip locked;

  if not found then
    if exists (select 1 from public.scheduled_posts where id = p_slot_id) then
      return jsonb_build_object('outcome', 'locked');
    end if;
    return jsonb_build_object('outcome', 'missing');
  end if;

  if v_row.status not in ('ready', 'publishing') then
    return jsonb_build_object('outcome', 'not_claimable', 'status', v_row.status);
  end if;

  if p_version < v_row.dispatch_version then
    return jsonb_build_object('outcome', 'stale', 'dispatch_version', v_row.dispatch_version);
  end if;

  if v_row.dispatch_at is null or v_row.dispatch_at > p_now then
    return jsonb_build_object('outcome', 'not_due', 'dispatch_at', v_row.dispatch_at, 'dispatch_version', v_row.dispatch_version);
  end if;

  select up.access_until into v_access_until
  from public.user_profiles up
  where up.id = v_row.user_id;

  if v_access_until is null or v_access_until <= p_now then
    return jsonb_build_object('outcome', 'access_lapsed');
  end if;

  update public.scheduled_posts
  set status = 'publishing',
      publish_not_before = p_now + p_lease,
      dispatch_hops = case when v_row.status = 'ready' then 0 else v_row.dispatch_hops + 1 end
  where id = p_slot_id;

  select to_jsonb(sp)
    || jsonb_build_object(
      'resumed', v_row.status = 'publishing',
      'schedules', (
        select jsonb_build_object(
          'id', s.id,
          'user_id', s.user_id,
          'persona_id', s.persona_id,
          'providers', s.providers,
          'youtube_account_ids', s.youtube_account_ids,
          'instagram_account_ids', s.instagram_account_ids,
          'linkedin_account_ids', s.linkedin_account_ids,
          'bluesky_account_ids', s.bluesky_account_ids,
          'threads_account_ids', s.threads_account_ids,
          'facebook_account_ids', s.facebook_account_ids,
          'pinterest_account_ids', s.pinterest_account_ids,
          'pinterest_board_id', s.pinterest_board_id,
          'threespeak_account_ids', s.threespeak_account_ids,
          'rumble_account_ids', s.rumble_account_ids,
          'fanvue_account_ids', s.fanvue_account_ids,
          'telegram_account_ids', s.telegram_account_ids,
          'personas', (
            select jsonb_build_object('name', p.name, 'ai_label', p.ai_label)
            from public.personas p
            where p.id = s.persona_id
          )
        )
        from public.schedules s
        where s.id = sp.schedule_id
      )
    )
  into v_slot
  from public.scheduled_posts sp
  where sp.id = p_slot_id;

  return jsonb_build_object('outcome', 'claimed', 'slot', v_slot);
end;
$$;

create or replace function public.expire_inactive_slot(
  p_slot_id uuid,
  p_now timestamptz
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  with due as (
    select sp.id
    from public.scheduled_posts sp
    join public.user_profiles up on up.id = sp.user_id
    where sp.id = p_slot_id
      and sp.status = 'ready'
      and sp.slot_at <= p_now
      and (up.access_until is null or up.access_until <= p_now)
    for update of sp skip locked
  ),
  expired as (
    update public.scheduled_posts sp
    set status = 'expired',
        publish_not_before = null
    from due
    where sp.id = due.id
    returning sp.id, sp.user_id, sp.title, sp.media_kind, sp.media_ref
  )
  select to_jsonb(expired) from expired;
$$;

create or replace function public.claim_activity_hook(
  p_user_id uuid,
  p_now timestamptz,
  p_min_interval interval
)
returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    update public.user_profiles
    set activity_hook_at = p_now
    where id = p_user_id
      and (activity_hook_at is null or activity_hook_at <= p_now - p_min_interval)
    returning id
  )
  select exists (select 1 from claimed);
$$;

alter function public.claim_publish_slot(uuid, bigint, timestamptz, interval) set statement_timeout = '30s';
alter function public.expire_inactive_slot(uuid, timestamptz) set statement_timeout = '30s';
alter function public.claim_activity_hook(uuid, timestamptz, interval) set statement_timeout = '30s';

do $$
begin
  revoke execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) from public;
  revoke execute on function public.expire_inactive_slot(uuid, timestamptz) from public;
  revoke execute on function public.claim_activity_hook(uuid, timestamptz, interval) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) from anon;
    revoke execute on function public.expire_inactive_slot(uuid, timestamptz) from anon;
    revoke execute on function public.claim_activity_hook(uuid, timestamptz, interval) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) from authenticated;
    revoke execute on function public.expire_inactive_slot(uuid, timestamptz) from authenticated;
    revoke execute on function public.claim_activity_hook(uuid, timestamptz, interval) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) to service_role;
    grant execute on function public.expire_inactive_slot(uuid, timestamptz) to service_role;
    grant execute on function public.claim_activity_hook(uuid, timestamptz, interval) to service_role;
  end if;
end $$;
