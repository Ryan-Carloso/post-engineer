-- Metrics readers skip posts whose social accounts are all gone (issue #876).
--
-- find_post_metrics_due and find_post_metrics_daily_due list a post only when
-- at least one of its publish outcomes points at a social account the owner
-- still has connected. A post whose accounts were all deleted is no longer
-- listed every hour; once the owner reconnects the account, the next hourly
-- run lists it again (same day for the daily reader, since no attempt marker
-- was written). post_metrics_outcome_connected mirrors metricsTargets and
-- resolveYouTubeMetricsTarget: failed outcomes and outcomes without an
-- accountId are not targets, and a YouTube placeholder accountId ('' or
-- 'unknown') matches any real YouTube account of the owner. Idempotent.

create or replace function public.post_metrics_outcome_connected(p_user_id uuid, p_outcome jsonb)
returns boolean
language sql
stable
set search_path = public
as $$
  select jsonb_typeof(p_outcome) = 'object'
    and coalesce(p_outcome->>'status', '') <> 'failed'
    and jsonb_typeof(p_outcome->'provider') = 'string'
    and jsonb_typeof(p_outcome->'accountId') = 'string'
    and p_outcome->>'accountId' <> ''
    and exists (
      select 1
      from public.social_accounts sa
      where sa.user_id = p_user_id
        and sa.provider = p_outcome->>'provider'
        and case
          when p_outcome->>'provider' = 'youtube' and lower(btrim(p_outcome->>'accountId')) in ('', 'unknown')
            then lower(btrim(sa.provider_account_id)) not in ('', 'unknown')
          else sa.provider_account_id = p_outcome->>'accountId'
        end
    );
$$;

drop function if exists public.find_post_metrics_due(timestamptz, integer);
create function public.find_post_metrics_due(p_now timestamptz, p_limit integer)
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
    values ('24h', 24), ('7d', 168), ('28d', 672)
  ),
  due as (
    select sp.id, sp.user_id, sp.published_at, sp.publish_outcomes, w.metrics_window
    from public.scheduled_posts sp
    join windows w
      on sp.published_at <= p_now - make_interval(hours => w.start_hours)
     and sp.published_at > p_now - make_interval(hours => w.start_hours + 24)
    where sp.status = 'published'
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
  order by
    exists (
      select 1 from public.post_metrics pm
      where pm.post_id = d.id and pm.metrics_window = d.metrics_window
    ),
    d.published_at
  limit p_limit;
$$;

drop function if exists public.find_post_metrics_daily_due(timestamptz, integer);
create function public.find_post_metrics_daily_due(p_now timestamptz, p_limit integer)
returns table (
  post_id uuid,
  user_id uuid,
  published_at timestamptz,
  publish_outcomes jsonb,
  collected_keys text[]
)
language sql
stable
security definer
set search_path = public
as $$
  select
    sp.id,
    sp.user_id,
    sp.published_at,
    sp.publish_outcomes,
    coalesce(
      (
        select array_agg(pmd.provider || ':' || pmd.external_id)
        from public.post_metrics_daily pmd
        where pmd.post_id = sp.id
          and pmd.snapshot_date = (p_now at time zone 'UTC')::date
      ),
      '{}'
    )
  from public.scheduled_posts sp
  where sp.status = 'published'
    and sp.published_at > p_now - interval '28 days'
    and sp.published_at <= p_now
    and not exists (
      select 1 from public.post_metrics_daily_attempts pda
      where pda.post_id = sp.id
        and pda.snapshot_date = (p_now at time zone 'UTC')::date
    )
    and jsonb_typeof(sp.publish_outcomes) = 'array'
    and exists (
      select 1 from jsonb_array_elements(sp.publish_outcomes) o(outcome)
      where public.post_metrics_outcome_connected(sp.user_id, o.outcome)
    )
  order by
    (select max(pmd.collected_at) from public.post_metrics_daily pmd where pmd.post_id = sp.id) asc nulls first,
    sp.published_at asc,
    sp.id asc
  limit p_limit;
$$;

do $$
begin
  revoke execute on function public.post_metrics_outcome_connected(uuid, jsonb) from public;
  revoke execute on function public.find_post_metrics_due(timestamptz, integer) from public;
  revoke execute on function public.find_post_metrics_daily_due(timestamptz, integer) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.post_metrics_outcome_connected(uuid, jsonb) from anon;
    revoke execute on function public.find_post_metrics_due(timestamptz, integer) from anon;
    revoke execute on function public.find_post_metrics_daily_due(timestamptz, integer) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.post_metrics_outcome_connected(uuid, jsonb) from authenticated;
    revoke execute on function public.find_post_metrics_due(timestamptz, integer) from authenticated;
    revoke execute on function public.find_post_metrics_daily_due(timestamptz, integer) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.post_metrics_outcome_connected(uuid, jsonb) to service_role;
    grant execute on function public.find_post_metrics_due(timestamptz, integer) to service_role;
    grant execute on function public.find_post_metrics_daily_due(timestamptz, integer) to service_role;
  end if;
end $$;
