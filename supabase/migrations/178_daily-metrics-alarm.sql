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
  v_daily_slot timestamptz;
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

  v_next_mark := least(v_next_mark, public.next_caption_event(p_user_id, p_now));

  if exists (
    select 1
    from public.scheduled_posts sp
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(sp.publish_outcomes) = 'array' then sp.publish_outcomes else '[]'::jsonb end
    ) o(outcome)
    where sp.user_id = p_user_id
      and sp.status = 'published'
      and sp.published_at > p_now - interval '90 days'
      and o.outcome->>'provider' in ('youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'facebook')
      and public.post_metrics_outcome_connected(sp.user_id, o.outcome)
  ) then
    v_daily_slot := date_trunc('day', p_now, 'UTC')
      + interval '22 hours 45 minutes'
      + make_interval(mins => (abs(hashtext(p_user_id::text)::bigint) % 45)::integer);
    if v_fired_at >= v_daily_slot then
      v_at := v_daily_slot + interval '24 hours';
    else
      v_at := greatest(v_daily_slot, p_now);
    end if;
  elsif v_next_mark is null then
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

alter function public.plan_metrics_alarm(uuid, timestamptz, boolean) set statement_timeout = '30s';

revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from public;
revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from anon;
revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from authenticated;
grant execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) to service_role;
