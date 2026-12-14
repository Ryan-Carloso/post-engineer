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
      and (
        sp.dispatch_at is null
        or sp.dispatch_set_at is null
        or (sp.status = 'ready' and sp.dispatch_at <= p_now - p_grace)
        or (sp.status = 'publishing' and sp.publish_not_before is not null and sp.publish_not_before <= p_now - p_grace)
      )
    order by sp.dispatch_at nulls first
    limit greatest(p_limit, 0)
    for update of sp skip locked
  )
  update public.scheduled_posts sp
  set publish_outcomes = sp.publish_outcomes,
      dispatch_version = sp.dispatch_version + 1,
      dispatch_set_at = null
  from stuck
  where sp.id = stuck.id
  returning sp.id;
$$;

alter function public.rearm_user_slot_dispatch(uuid, timestamptz, interval, integer) set statement_timeout = '30s';
