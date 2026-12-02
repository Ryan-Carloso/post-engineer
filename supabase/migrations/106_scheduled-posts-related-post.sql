-- 106 — a short links to the long video it was cut from.
--
-- scheduled_posts.related_post_id points at the slot of the long video. The
-- publisher puts that video's public link in the short's description and first
-- comment, so the short can only be claimed once the long slot reached a
-- terminal state: claim_next_publish_slot skips a ready slot whose related slot
-- is still pending, ready, awaiting_approval or publishing. A long slot that
-- ended failed or expired lets the short through, and the publisher then fails
-- the short with an explicit reason instead of publishing it without the link.
-- Deleting the long slot clears the link (on delete set null).

alter table public.scheduled_posts
  add column if not exists related_post_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_related_post_id_fkey'
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_related_post_id_fkey
      foreign key (related_post_id) references public.scheduled_posts(id) on delete set null;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_related_post_not_self'
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_related_post_not_self
      check (related_post_id is null or related_post_id <> id);
  end if;
end $$;

create index if not exists scheduled_posts_related_post_id_idx
  on public.scheduled_posts (related_post_id)
  where related_post_id is not null;

create or replace function public.claim_next_publish_slot(
  p_now timestamptz,
  p_lease interval
)
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '30s'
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
      (
        sp.status = 'ready'
        and sp.slot_at <= p_now
        and not exists (
          select 1
          from public.scheduled_posts long_slot
          where long_slot.id = sp.related_post_id
            and long_slot.status not in ('published', 'failed', 'expired')
        )
      )
      or sp.status = 'publishing'
    )
    and (sp.publish_not_before is null or sp.publish_not_before <= p_now)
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

do $$
begin
  revoke execute on function public.claim_next_publish_slot(timestamptz, interval) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.claim_next_publish_slot(timestamptz, interval) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.claim_next_publish_slot(timestamptz, interval) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_next_publish_slot(timestamptz, interval) to service_role;
  end if;
end $$;
