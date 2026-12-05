create or replace function public.record_persona_image_use(p_persona_id uuid, p_image_id uuid, p_user_id uuid default null)
returns void
language plpgsql
set search_path = public
as $$
begin
  update public.personas
  set recent_image_ids =
    (array[p_image_id] || array_remove(coalesce(recent_image_ids, '{}'), p_image_id))[1:3]
  where id = p_persona_id
    and user_id = coalesce(auth.uid(), p_user_id);
  if not found then
    raise exception 'persona % not found for caller', p_persona_id using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.set_primary_persona_image(p_persona_id uuid, p_image_id uuid, p_user_id uuid default null)
returns void
language plpgsql
set search_path = public
as $$
begin
  perform 1 from public.personas
  where id = p_persona_id
    and user_id = coalesce(auth.uid(), p_user_id)
  for update;
  if not found then
    raise exception 'persona % not found for caller', p_persona_id using errcode = 'P0002';
  end if;
  update public.persona_images
  set is_primary = false
  where persona_id = p_persona_id and is_primary;
  update public.persona_images
  set is_primary = true
  where id = p_image_id and persona_id = p_persona_id;
  if not found then
    raise exception 'image % does not belong to persona %', p_image_id, p_persona_id
      using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.delete_slot_if_not_last(
  p_slot_id uuid,
  p_user_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schedule_id uuid;
  v_status text;
  v_remaining int;
begin
  select schedule_id, status into v_schedule_id, v_status
  from public.scheduled_posts
  where id = p_slot_id and user_id = p_user_id
  for update;

  if not found then
    return 'not_found';
  end if;

  if v_status not in ('pending', 'ready', 'failed') then
    return 'not_deletable';
  end if;

  select count(*) into v_remaining
  from public.scheduled_posts
  where schedule_id = v_schedule_id and id <> p_slot_id;

  if v_remaining = 0 then
    return 'is_last_slot';
  end if;

  delete from public.scheduled_posts
  where id = p_slot_id and user_id = p_user_id;

  return 'deleted';
end;
$$;

do $$
begin
  revoke execute on function public.find_zombie_schedule_candidates(timestamptz) from public;
  revoke execute on function public.find_stuck_generations(timestamptz) from public;
  revoke execute on function public.refund_batch_tokens(uuid, text, text, numeric, text, text) from public;
  revoke execute on function public.settle_batch_clawback(uuid, jsonb, jsonb) from public;
  revoke execute on function public.restore_batch_discount_credit(uuid, text, text, numeric) from public;
  revoke execute on function public.delete_slot_if_not_last(uuid, uuid) from public;
  revoke execute on function public.record_persona_image_use(uuid, uuid, uuid) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.find_zombie_schedule_candidates(timestamptz) from anon;
    revoke execute on function public.find_stuck_generations(timestamptz) from anon;
    revoke execute on function public.refund_batch_tokens(uuid, text, text, numeric, text, text) from anon;
    revoke execute on function public.settle_batch_clawback(uuid, jsonb, jsonb) from anon;
    revoke execute on function public.restore_batch_discount_credit(uuid, text, text, numeric) from anon;
    revoke execute on function public.delete_slot_if_not_last(uuid, uuid) from anon;
    revoke execute on function public.record_persona_image_use(uuid, uuid, uuid) from anon;
    revoke execute on function public.set_primary_persona_image(uuid, uuid, uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.find_zombie_schedule_candidates(timestamptz) from authenticated;
    revoke execute on function public.find_stuck_generations(timestamptz) from authenticated;
    revoke execute on function public.refund_batch_tokens(uuid, text, text, numeric, text, text) from authenticated;
    revoke execute on function public.settle_batch_clawback(uuid, jsonb, jsonb) from authenticated;
    revoke execute on function public.restore_batch_discount_credit(uuid, text, text, numeric) from authenticated;
    revoke execute on function public.delete_slot_if_not_last(uuid, uuid) from authenticated;
    revoke execute on function public.record_persona_image_use(uuid, uuid, uuid) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.find_zombie_schedule_candidates(timestamptz) to service_role;
    grant execute on function public.find_stuck_generations(timestamptz) to service_role;
    grant execute on function public.refund_batch_tokens(uuid, text, text, numeric, text, text) to service_role;
    grant execute on function public.settle_batch_clawback(uuid, jsonb, jsonb) to service_role;
    grant execute on function public.restore_batch_discount_credit(uuid, text, text, numeric) to service_role;
    grant execute on function public.delete_slot_if_not_last(uuid, uuid) to service_role;
    grant execute on function public.record_persona_image_use(uuid, uuid, uuid) to service_role;
    grant execute on function public.set_primary_persona_image(uuid, uuid, uuid) to service_role;
  end if;
end $$;

do $$
begin
  revoke execute on function public.set_primary_persona_image(uuid, uuid, uuid) from public;
end $$;

alter table public.mcp_oauth_clients enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.mcp_oauth_clients from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.mcp_oauth_clients from authenticated;
  end if;
end $$;
