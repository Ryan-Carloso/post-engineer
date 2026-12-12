create or replace function public.rearm_user_slot_dispatch(
  p_user_id uuid,
  p_now timestamptz,
  p_grace interval,
  p_limit integer
)
returns setof uuid
language sql
security definer
set search_path = public
as $$
  with stuck as (
    select sp.id
    from public.scheduled_posts sp
    where sp.user_id = p_user_id
      and sp.status in ('ready', 'publishing')
      and sp.dispatch_at is not null
      and (
        (sp.status = 'ready' and (sp.dispatch_set_at is null or sp.dispatch_at <= p_now - p_grace))
        or (sp.status = 'publishing' and sp.publish_not_before is not null and sp.publish_not_before <= p_now - p_grace)
      )
    order by sp.dispatch_at
    limit greatest(p_limit, 0)
    for update of sp skip locked
  )
  update public.scheduled_posts sp
  set dispatch_version = sp.dispatch_version + 1,
      dispatch_set_at = null
  from stuck
  where sp.id = stuck.id
  returning sp.id;
$$;

alter function public.rearm_user_slot_dispatch(uuid, timestamptz, interval, integer) set statement_timeout = '30s';

do $$
begin
  revoke execute on function public.rearm_user_slot_dispatch(uuid, timestamptz, interval, integer) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.rearm_user_slot_dispatch(uuid, timestamptz, interval, integer) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.rearm_user_slot_dispatch(uuid, timestamptz, interval, integer) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.rearm_user_slot_dispatch(uuid, timestamptz, interval, integer) to service_role;
  end if;
end $$;
