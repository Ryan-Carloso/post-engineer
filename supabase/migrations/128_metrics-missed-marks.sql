-- A missed metrics mark is collected at the next fire: the 72 h grace window is gone.
-- Without it a fire lost to a Worker incident, a budget overrun or a cold alarm left
-- that snapshot uncollected forever. `plan_metrics_alarm` shares the same rule, so the
-- user's alarm keeps pointing at the oldest mark that has no snapshot yet.

create or replace function public.find_user_post_metrics_due(p_user_id uuid, p_now timestamptz, p_limit integer)
returns table (
  post_id uuid,
  user_id uuid,
  published_at timestamptz,
  publish_outcomes jsonb,
  metrics_window text,
  collected_keys text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with windows(metrics_window, start_hours) as (
    values ('3d', 72), ('7d', 168), ('28d', 672)
  ),
  due as (
    select sp.id, sp.user_id, sp.published_at, sp.publish_outcomes, w.metrics_window, w.start_hours
    from public.scheduled_posts sp
    join windows w
      on sp.published_at <= p_now - make_interval(hours => w.start_hours)
    where sp.user_id = p_user_id
      and sp.status = 'published'
      and not exists (
        select 1 from public.post_metrics_done pmd
        where pmd.post_id = sp.id and pmd.metrics_window = w.metrics_window
      )
      and jsonb_typeof(sp.publish_outcomes) = 'array'
      and exists (
        select 1 from jsonb_array_elements(sp.publish_outcomes) o(outcome)
        where public.post_metrics_outcome_connected(sp.user_id, o.outcome)
      )
  )
  select
    d.id,
    d.user_id,
    d.published_at,
    d.publish_outcomes,
    d.metrics_window,
    coalesce(
      (
        select array_agg(pm.provider || ':' || pm.external_id)
        from public.post_metrics pm
        where pm.post_id = d.id
          and pm.metrics_window = d.metrics_window
          and not (
            pm.provider = 'youtube'
            and (pm.analytics_status is null or pm.analytics_status = 'scope_missing')
          )
      ),
      '{}'
    )
  from due d
  order by d.published_at + make_interval(hours => d.start_hours), d.id
  limit p_limit;
$$;

create or replace function public.plan_metrics_alarm(p_user_id uuid, p_now timestamptz, p_fired boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fired_at timestamptz;
  v_version bigint;
  v_next_mark timestamptz;
  v_at timestamptz;
begin
  update public.user_profiles
  set metrics_alarm_fired_at = case when p_fired then p_now else metrics_alarm_fired_at end,
      metrics_alarm_version = metrics_alarm_version + 1
  where id = p_user_id
  returning metrics_alarm_fired_at, metrics_alarm_version into v_fired_at, v_version;

  if not found then
    return jsonb_build_object('outcome', 'missing');
  end if;

  select min(sp.published_at + make_interval(hours => w.start_hours))
  into v_next_mark
  from public.scheduled_posts sp
  cross join (values ('3d', 72), ('7d', 168), ('28d', 672)) w(metrics_window, start_hours)
  where sp.user_id = p_user_id
    and sp.status = 'published'
    and sp.published_at is not null
    and not exists (
      select 1 from public.post_metrics_done pmd
      where pmd.post_id = sp.id and pmd.metrics_window = w.metrics_window
    )
    and jsonb_typeof(sp.publish_outcomes) = 'array'
    and exists (
      select 1 from jsonb_array_elements(sp.publish_outcomes) o(outcome)
      where public.post_metrics_outcome_connected(sp.user_id, o.outcome)
    );

  if v_next_mark is null then
    v_at := null;
  else
    v_at := greatest(v_next_mark, p_now, coalesce(v_fired_at + interval '24 hours', v_next_mark));
  end if;

  update public.user_profiles
  set metrics_alarm_at = v_at,
      metrics_alarm_set_at = null
  where id = p_user_id;

  return jsonb_build_object('outcome', 'planned', 'at', v_at, 'version', v_version, 'fired_at', v_fired_at);
end;
$$;
