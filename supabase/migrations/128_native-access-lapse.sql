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
  v_lapsed boolean;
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

  v_lapsed := v_access_until is null or v_access_until <= p_now;

  if not v_lapsed then
    update public.scheduled_posts
    set status = 'publishing',
        publish_not_before = p_now + p_lease,
        dispatch_hops = case when v_row.status = 'ready' then 0 else v_row.dispatch_hops + 1 end
    where id = p_slot_id;
  end if;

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

  if v_lapsed then
    return jsonb_build_object('outcome', 'access_lapsed', 'slot', v_slot);
  end if;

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
      and sp.status in ('ready', 'publishing')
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
