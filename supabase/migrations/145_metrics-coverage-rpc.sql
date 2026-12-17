create or replace function public.get_metrics_coverage(
  p_user_id uuid,
  p_metrics_window text,
  p_since timestamptz,
  p_post_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with capped as (
    select sp.id, sp.published_at, sp.publish_outcomes, s.persona_id
    from public.scheduled_posts sp
    left join public.schedules s
      on s.id = sp.schedule_id and s.user_id = p_user_id
    where sp.user_id = p_user_id
      and sp.status = 'published'
      and sp.published_at >= p_since
      and (p_post_id is null or sp.id = p_post_id)
    order by sp.published_at desc, sp.id asc
    limit 501
  ),
  kept as (
    select c.id, c.published_at, c.publish_outcomes, c.persona_id
    from capped c
    order by c.published_at desc, c.id asc
    limit 500
  ),
  done as (
    select pmd.post_id
    from public.post_metrics_done pmd
    join kept k on k.id = pmd.post_id
    where pmd.metrics_window = p_metrics_window
  ),
  collected as (
    select pm.post_id, pm.provider, pm.external_id
    from public.post_metrics pm
    join kept k on k.id = pm.post_id
    where pm.user_id = p_user_id
      and pm.metrics_window = p_metrics_window
    order by pm.collected_at desc
    limit 5000
  )
  select jsonb_build_object(
    'posts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', k.id,
          'persona_id', k.persona_id,
          'published_at', k.published_at,
          'outcomes', case
            when jsonb_typeof(k.publish_outcomes) = 'array' then (
              select coalesce(jsonb_agg(
                case
                  when jsonb_typeof(o.outcome) = 'object' then (
                    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                    from jsonb_each(o.outcome) e
                    where e.key in ('provider', 'accountId', 'status', 'postId', 'videoUrl')
                  )
                  else o.outcome
                end
                order by o.ord
              ), '[]'::jsonb)
              from jsonb_array_elements(k.publish_outcomes) with ordinality as o(outcome, ord)
            )
            else '[]'::jsonb
          end
        )
        order by k.published_at desc, k.id asc
      )
      from kept k
    ), '[]'::jsonb),
    'done', coalesce((select jsonb_agg(d.post_id) from done d), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('post_id', c.post_id, 'provider', c.provider, 'external_id', c.external_id))
      from collected c
    ), '[]'::jsonb),
    'posts_truncated', (select count(*) > 500 from capped)
  );
$$;

alter function public.get_metrics_coverage(uuid, text, timestamptz, uuid) set statement_timeout = '30s';

do $$
begin
  revoke execute on function public.get_metrics_coverage(uuid, text, timestamptz, uuid) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.get_metrics_coverage(uuid, text, timestamptz, uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.get_metrics_coverage(uuid, text, timestamptz, uuid) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.get_metrics_coverage(uuid, text, timestamptz, uuid) to service_role;
  end if;
end $$;
