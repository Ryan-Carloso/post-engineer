alter table public.publish_ledger add column if not exists claimed_at timestamptz;
update public.publish_ledger set claimed_at = created_at where claimed_at is null;
alter table public.publish_ledger alter column claimed_at set default now();
alter table public.publish_ledger alter column claimed_at set not null;

create index if not exists publish_ledger_user_claimed_idx
  on public.publish_ledger (user_id, claimed_at)
  where status in ('published', 'in_progress');
drop index if exists public.publish_ledger_user_month_idx;

create or replace function public.monthly_published_posts(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.publish_ledger
  where user_id = p_user_id
    and status in ('published', 'in_progress')
    and claimed_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
$$;

create or replace function public.lock_monthly_posts(p_user_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('monthly_posts:' || p_user_id::text, 0));
$$;

create or replace function public.monthly_posts_used(
  p_user_id uuid,
  p_now timestamptz,
  p_except_slot uuid default null
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  with counted as (
    select 1
    from public.publish_ledger pl
    where pl.user_id = p_user_id
      and pl.status in ('published', 'in_progress')
      and pl.claimed_at >= date_trunc('month', p_now at time zone 'utc') at time zone 'utc'
  ),
  publishing as (
    select greatest(1, (
      select count(*)
      from jsonb_each(to_jsonb(s)) c
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(c.value) = 'array' then c.value else '[]'::jsonb end
      )
      where c.key like '%\_account\_ids'
        and replace(replace(c.key, '_account_ids', ''), 'threespeak', '3speak') = any (s.providers)
    )) as accounts,
    (
      select count(*)
      from public.publish_ledger pl
      where pl.user_id = p_user_id
        and pl.status in ('published', 'in_progress')
        and pl.claimed_at >= sp.created_at
        and starts_with(pl.key, 'publish:slot:' || sp.id::text || ':')
    ) as claimed
    from public.scheduled_posts sp
    join public.schedules s on s.id = sp.schedule_id
    where sp.user_id = p_user_id
      and sp.status = 'publishing'
      and sp.id is distinct from p_except_slot
  )
  select (
    (select count(*) from counted)
    + coalesce((select sum(greatest(accounts - claimed, 0)) from publishing), 0)
  )::integer;
$$;

create or replace function public.claim_publish_ledger(
  p_key text,
  p_provider text,
  p_account_id text,
  p_user_id uuid,
  p_lease_seconds integer,
  p_token text,
  p_previous_token text,
  p_reclaim boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.publish_ledger%rowtype;
  v_attempt integer;
  v_ours boolean;
begin
  perform public.lock_monthly_posts(p_user_id);

  for v_attempt in 1..3 loop
    select * into v_row from public.publish_ledger where key = p_key for update;

    if found then
      if v_row.user_id <> p_user_id then
        return jsonb_build_object('outcome', 'forbidden');
      end if;
      exit;
    end if;

    insert into public.publish_ledger (key, provider, account_id, user_id, status, lease_until, claim_token, claimed_at)
    values (p_key, p_provider, p_account_id, p_user_id, 'in_progress', now() + make_interval(secs => p_lease_seconds), p_token, clock_timestamp())
    on conflict (key) do nothing;
    if found then
      return jsonb_build_object('outcome', 'claimed');
    end if;
  end loop;
  if not found then
    raise exception 'claim_publish_ledger: key % never materialized', p_key;
  end if;

  if v_row.status = 'published' then
    return jsonb_build_object('outcome', 'published', 'result', v_row.result);
  end if;

  if v_row.status = 'unknown' then
    return jsonb_build_object('outcome', 'unknown');
  end if;

  v_ours := p_previous_token is not null and v_row.claim_token = p_previous_token;

  if v_row.status = 'in_progress' then
    if v_row.lease_until > now() and not v_ours then
      return jsonb_build_object('outcome', 'in_progress');
    end if;
    if v_row.lease_until <= now() and not v_ours and not coalesce(p_reclaim, false) then
      return jsonb_build_object('outcome', 'orphaned');
    end if;
  end if;

  update public.publish_ledger
  set status = 'in_progress', lease_until = now() + make_interval(secs => p_lease_seconds),
      claimed_at = case
        when v_row.status = 'in_progress' and v_ours then claimed_at
        else clock_timestamp()
      end,
      claim_token = p_token, result = null, error = null, error_code = null,
      updated_at = now()
  where key = p_key;
  return jsonb_build_object('outcome', 'claimed');
end;
$$;

create or replace function public.claim_direct_publish(
  p_user_id uuid,
  p_lease_seconds integer,
  p_monthly_limit integer,
  p_claims jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used integer;
  v_claim jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_claimed boolean := false;
begin
  perform public.lock_monthly_posts(p_user_id);
  v_used := public.monthly_posts_used(p_user_id, now());

  begin
    for v_claim in select c.value from jsonb_array_elements(p_claims) with ordinality c order by c.ordinality loop
      v_result := public.claim_publish_ledger(
        v_claim->>'key', v_claim->>'provider', v_claim->>'account_id',
        p_user_id, p_lease_seconds, v_claim->>'token', null, false
      );
      v_claimed := v_claimed or v_result->>'outcome' = 'claimed';
      v_results := v_results || jsonb_build_array(v_result);
    end loop;
    if v_claimed and v_used >= p_monthly_limit then
      raise exception 'monthly post limit reached' using errcode = 'PML01';
    end if;
  exception
    when sqlstate 'PML01' then
      return jsonb_build_object('outcome', 'monthly_limit_reached', 'monthly_published_posts', v_used);
  end;

  return jsonb_build_object('outcome', 'claimed', 'claims', v_results);
end;
$$;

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
    perform public.lock_monthly_posts(v_row.user_id);
    v_monthly := public.monthly_posts_used(v_row.user_id, p_now, p_slot_id);

    if v_monthly >= 1000 then
      update public.scheduled_posts
      set publish_not_before = (date_trunc('month', p_now at time zone 'utc') + interval '1 month') at time zone 'utc'
      where id = p_slot_id;
      return jsonb_build_object(
        'outcome', 'monthly_limit_reached',
        'monthly_published_posts', v_monthly,
        'monthly_post_limit', 1000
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
          'fanvue_account_ids', s.fanvue_account_ids,
          'telegram_account_ids', s.telegram_account_ids,
          'tumblr_account_ids', s.tumblr_account_ids,
          'ghost_account_ids', s.ghost_account_ids,
          'wordpress_account_ids', s.wordpress_account_ids,
          'blogger_account_ids', s.blogger_account_ids,
          'mastodon_account_ids', s.mastodon_account_ids,
          'devto_account_ids', s.devto_account_ids,
          'hashnode_account_ids', s.hashnode_account_ids,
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
  v_user_id uuid;
  v_resumed boolean;
  v_slot jsonb;
  v_full_users uuid[] := '{}';
begin
  loop
    select sp.id, sp.user_id, sp.status = 'publishing'
    into v_id, v_user_id, v_resumed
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
        or (sp.user_id <> all (v_full_users) and (
          select count(*)::integer
          from public.publish_ledger pl
          where pl.user_id = sp.user_id
            and pl.status in ('published', 'in_progress')
            and pl.claimed_at >= date_trunc('month', p_now at time zone 'utc') at time zone 'utc'
        ) < 1000)
      )
    order by sp.slot_at, sp.id
    limit 1
    for update of sp skip locked;

    if v_id is null then
      return null;
    end if;

    exit when v_resumed;
    perform public.lock_monthly_posts(v_user_id);
    exit when public.monthly_posts_used(v_user_id, p_now, v_id) < 1000;
    v_full_users := array_append(v_full_users, v_user_id);
  end loop;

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
          'fanvue_account_ids', s.fanvue_account_ids,
          'telegram_account_ids', s.telegram_account_ids,
          'tumblr_account_ids', s.tumblr_account_ids,
          'ghost_account_ids', s.ghost_account_ids,
          'wordpress_account_ids', s.wordpress_account_ids,
          'blogger_account_ids', s.blogger_account_ids,
          'mastodon_account_ids', s.mastodon_account_ids,
          'devto_account_ids', s.devto_account_ids,
          'hashnode_account_ids', s.hashnode_account_ids,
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

do $$
begin
  revoke execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) from public;
  revoke execute on function public.claim_next_publish_slot(timestamptz, interval) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) from anon;
    revoke execute on function public.claim_next_publish_slot(timestamptz, interval) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) from authenticated;
    revoke execute on function public.claim_next_publish_slot(timestamptz, interval) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) to service_role;
    grant execute on function public.claim_next_publish_slot(timestamptz, interval) to service_role;
  end if;
end $$;

do $$
begin
  revoke execute on function public.lock_monthly_posts(uuid) from public;
  revoke execute on function public.monthly_posts_used(uuid, timestamptz, uuid) from public;
  revoke execute on function public.claim_direct_publish(uuid, integer, integer, jsonb) from public;
  revoke execute on function public.claim_publish_ledger(text, text, text, uuid, integer, text, text, boolean) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.lock_monthly_posts(uuid) from anon;
    revoke execute on function public.monthly_posts_used(uuid, timestamptz, uuid) from anon;
    revoke execute on function public.claim_direct_publish(uuid, integer, integer, jsonb) from anon;
    revoke execute on function public.claim_publish_ledger(text, text, text, uuid, integer, text, text, boolean) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.lock_monthly_posts(uuid) from authenticated;
    revoke execute on function public.monthly_posts_used(uuid, timestamptz, uuid) from authenticated;
    revoke execute on function public.claim_direct_publish(uuid, integer, integer, jsonb) from authenticated;
    revoke execute on function public.claim_publish_ledger(text, text, text, uuid, integer, text, text, boolean) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.lock_monthly_posts(uuid) to service_role;
    grant execute on function public.monthly_posts_used(uuid, timestamptz, uuid) to service_role;
    grant execute on function public.claim_direct_publish(uuid, integer, integer, jsonb) to service_role;
    grant execute on function public.claim_publish_ledger(text, text, text, uuid, integer, text, text, boolean) to service_role;
  end if;
end $$;
