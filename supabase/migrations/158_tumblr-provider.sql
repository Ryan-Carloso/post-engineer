alter table public.schedules
  add column if not exists tumblr_account_ids text[] not null default '{}';

alter table public.oauth_states
  add column if not exists pending_tokens text,
  add column if not exists pending_blogs jsonb;

alter table public.social_accounts
  drop constraint if exists social_accounts_provider_check;
alter table public.social_accounts
  add constraint social_accounts_provider_check
  check (provider = any (array['youtube'::text, 'instagram'::text, 'bluesky'::text, 'linkedin'::text, 'threads'::text, 'facebook'::text, 'pinterest'::text, '3speak'::text, 'rumble'::text, 'fanvue'::text, 'telegram'::text, 'tumblr'::text, 'ghost'::text, 'wordpress'::text, 'blogger'::text, 'kick'::text, 'mastodon'::text]));

alter table public.post_metrics
  drop constraint if exists post_metrics_provider_check;
alter table public.post_metrics
  add constraint post_metrics_provider_check
  check (provider = any (array['youtube'::text, 'instagram'::text, 'bluesky'::text, 'linkedin'::text, 'threads'::text, 'facebook'::text, 'pinterest'::text, '3speak'::text, 'rumble'::text, 'fanvue'::text, 'telegram'::text, 'tumblr'::text, 'ghost'::text, 'wordpress'::text, 'blogger'::text, 'mastodon'::text]));

alter table public.post_metrics_daily
  drop constraint if exists post_metrics_daily_provider_check;
alter table public.post_metrics_daily
  add constraint post_metrics_daily_provider_check
  check (provider = any (array['youtube'::text, 'instagram'::text, 'bluesky'::text, 'linkedin'::text, 'threads'::text, 'facebook'::text, 'pinterest'::text, '3speak'::text, 'rumble'::text, 'fanvue'::text, 'telegram'::text, 'tumblr'::text, 'ghost'::text, 'wordpress'::text, 'blogger'::text, 'mastodon'::text]));

create table if not exists public.social_token_refresh_leases (
  account_id uuid primary key references public.social_accounts(id) on delete cascade,
  lease_id uuid not null,
  acquired_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table public.social_token_refresh_leases enable row level security;
revoke all on table public.social_token_refresh_leases from anon, authenticated;
grant all on table public.social_token_refresh_leases to service_role;

create or replace function public.acquire_social_token_refresh_lease(
  p_account_id uuid,
  p_lease_id uuid,
  p_now timestamptz,
  p_lease interval
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.social_token_refresh_leases as l (account_id, lease_id, acquired_at, expires_at)
  values (p_account_id, p_lease_id, p_now, p_now + p_lease)
  on conflict (account_id) do update
    set lease_id = excluded.lease_id,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at
    where l.expires_at <= p_now
       or l.lease_id = excluded.lease_id;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.release_social_token_refresh_lease(
  p_account_id uuid,
  p_lease_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  delete from public.social_token_refresh_leases
  where account_id = p_account_id
    and lease_id = p_lease_id;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke execute on function public.acquire_social_token_refresh_lease(uuid, uuid, timestamptz, interval) from public;
revoke execute on function public.acquire_social_token_refresh_lease(uuid, uuid, timestamptz, interval) from anon;
revoke execute on function public.acquire_social_token_refresh_lease(uuid, uuid, timestamptz, interval) from authenticated;
grant execute on function public.acquire_social_token_refresh_lease(uuid, uuid, timestamptz, interval) to service_role;
revoke execute on function public.release_social_token_refresh_lease(uuid, uuid) from public;
revoke execute on function public.release_social_token_refresh_lease(uuid, uuid) from anon;
revoke execute on function public.release_social_token_refresh_lease(uuid, uuid) from authenticated;
grant execute on function public.release_social_token_refresh_lease(uuid, uuid) to service_role;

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
  v_monthly integer;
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

  if not v_lapsed and v_row.status = 'ready' then
    select count(*)::integer into v_monthly
    from public.publish_ledger pl
    where pl.user_id = v_row.user_id
      and pl.status in ('published', 'in_progress')
      and pl.created_at >= date_trunc('month', p_now at time zone 'utc') at time zone 'utc';

    if v_monthly >= 200 then
      update public.scheduled_posts
      set publish_not_before = (date_trunc('month', p_now at time zone 'utc') + interval '1 month') at time zone 'utc'
      where id = p_slot_id;
      return jsonb_build_object(
        'outcome', 'monthly_limit_reached',
        'monthly_published_posts', v_monthly,
        'monthly_post_limit', 200
      );
    end if;
  end if;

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
          'tumblr_account_ids', s.tumblr_account_ids,
          'ghost_account_ids', s.ghost_account_ids,
          'wordpress_account_ids', s.wordpress_account_ids,
          'blogger_account_ids', s.blogger_account_ids,
          'mastodon_account_ids', s.mastodon_account_ids,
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

create or replace function public.claim_next_publish_slot(
  p_now timestamptz,
  p_lease interval
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_resumed boolean;
  v_slot jsonb;
begin
  select sp.id, sp.status = 'publishing'
  into v_id, v_resumed
  from public.scheduled_posts sp
  join public.user_profiles up on up.id = sp.user_id
  where up.access_until > p_now
    and (
      (sp.status = 'ready' and sp.slot_at <= p_now)
      or sp.status = 'publishing'
    )
    and (sp.publish_not_before is null or sp.publish_not_before <= p_now)
    and (
      sp.status = 'publishing'
      or (
        select count(*)::integer
        from public.publish_ledger pl
        where pl.user_id = sp.user_id
          and pl.status in ('published', 'in_progress')
          and pl.created_at >= date_trunc('month', p_now at time zone 'utc') at time zone 'utc'
      ) < 200
    )
  order by sp.slot_at, sp.id
  limit 1
  for update of sp skip locked;

  if v_id is null then
    return null;
  end if;

  update public.scheduled_posts
  set status = 'publishing',
      publish_not_before = p_now + p_lease
  where id = v_id;

  select to_jsonb(sp)
    || jsonb_build_object(
      'resumed', v_resumed,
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
          'tumblr_account_ids', s.tumblr_account_ids,
          'ghost_account_ids', s.ghost_account_ids,
          'wordpress_account_ids', s.wordpress_account_ids,
          'blogger_account_ids', s.blogger_account_ids,
          'mastodon_account_ids', s.mastodon_account_ids,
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
  where sp.id = v_id;

  return v_slot;
end;
$$;

alter function public.claim_next_publish_slot(timestamptz, interval) set statement_timeout = '30s';
alter function public.claim_publish_slot(uuid, bigint, timestamptz, interval) set statement_timeout = '30s';
