create or replace function public.claim_owner_alert_budget(
  p_user_id uuid
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed_key text;
  sent_last_day integer;
  sent_last_week integer;
begin
  if p_user_id is null then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select
    count(*) filter (where sent_at > now() - interval '1 day'),
    count(*) filter (where sent_at > now() - interval '7 days')
  into sent_last_day, sent_last_week
  from public.owner_alert_notices
  where user_id = p_user_id
    and dedup_key like 'budget:nonactionable:%';
  if sent_last_day >= 1 or sent_last_week >= 2 then
    return null;
  end if;
  claimed_key := 'budget:nonactionable:' || gen_random_uuid()::text;
  insert into public.owner_alert_notices (user_id, dedup_key)
  values (p_user_id, claimed_key);
  return claimed_key;
end;
$$;

create or replace function public.record_owner_alert_suppressed(
  p_user_id uuid,
  p_dedup_key text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null or p_dedup_key is null or length(btrim(p_dedup_key)) = 0 then
    return;
  end if;
  insert into public.owner_alert_notices (user_id, dedup_key)
  values (p_user_id, p_dedup_key)
  on conflict (user_id, dedup_key) do update
    set sent_at = now();
end;
$$;

create or replace function public.list_owner_alert_suppressed(
  p_user_id uuid
) returns setof text
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select dedup_key
  from public.owner_alert_notices
  where user_id = p_user_id
    and dedup_key like 'suppressed:%'
  order by sent_at, dedup_key;
end;
$$;

create or replace function public.clear_owner_alert_suppressed(
  p_user_id uuid,
  p_keys text[]
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null or p_keys is null then
    return;
  end if;
  delete from public.owner_alert_notices
  where user_id = p_user_id
    and dedup_key = any(p_keys);
end;
$$;

do $$
begin
  revoke execute on function public.claim_owner_alert_budget(uuid) from public;
  revoke execute on function public.record_owner_alert_suppressed(uuid, text) from public;
  revoke execute on function public.list_owner_alert_suppressed(uuid) from public;
  revoke execute on function public.clear_owner_alert_suppressed(uuid, text[]) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.claim_owner_alert_budget(uuid) from anon;
    revoke execute on function public.record_owner_alert_suppressed(uuid, text) from anon;
    revoke execute on function public.list_owner_alert_suppressed(uuid) from anon;
    revoke execute on function public.clear_owner_alert_suppressed(uuid, text[]) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.claim_owner_alert_budget(uuid) from authenticated;
    revoke execute on function public.record_owner_alert_suppressed(uuid, text) from authenticated;
    revoke execute on function public.list_owner_alert_suppressed(uuid) from authenticated;
    revoke execute on function public.clear_owner_alert_suppressed(uuid, text[]) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_owner_alert_budget(uuid) to service_role;
    grant execute on function public.record_owner_alert_suppressed(uuid, text) to service_role;
    grant execute on function public.list_owner_alert_suppressed(uuid) to service_role;
    grant execute on function public.clear_owner_alert_suppressed(uuid, text[]) to service_role;
  end if;
end $$;
