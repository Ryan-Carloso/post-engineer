do $$
declare
  c record;
begin
  for c in
    select con.conname, rel.relname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname in ('post_metrics', 'post_metrics_done')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%metrics_window%'
  loop
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
  end loop;
end $$;

alter table public.post_metrics
  add constraint post_metrics_metrics_window_check
  check (metrics_window in ('24h', '3d', '7d', '28d'));

alter table public.post_metrics_done
  add constraint post_metrics_done_metrics_window_check
  check (metrics_window in ('24h', '3d', '7d', '28d'));

alter table public.post_metrics
  add column if not exists age_seconds bigint;

alter table public.user_profiles
  add column if not exists metrics_alarm_fired_at timestamptz,
  add column if not exists metrics_alarm_at timestamptz,
  add column if not exists metrics_alarm_version bigint not null default 0,
  add column if not exists metrics_alarm_set_at timestamptz;

create table if not exists public.post_metrics_latest (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.scheduled_posts(id) on delete cascade,
  user_id uuid not null,
  provider text not null,
  account_id text not null,
  external_id text not null,
  views bigint,
  likes bigint,
  comments bigint,
  saves bigint,
  fetched_at timestamptz,
  refresh_claimed_at timestamptz,
  daily_series jsonb,
  series_fetched_at timestamptz,
  series_claimed_at timestamptz,
  unique (post_id, provider, external_id)
);

create index if not exists post_metrics_latest_user_idx
  on public.post_metrics_latest (user_id, fetched_at desc);

alter table public.post_metrics_latest enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_metrics_latest'
      and policyname = 'post_metrics_latest_select_own'
  ) then
    create policy post_metrics_latest_select_own on public.post_metrics_latest
      for select using (auth.uid() = user_id);
  end if;
end $$;

create index if not exists scheduled_posts_user_published_idx
  on public.scheduled_posts (user_id, published_at desc)
  where status = 'published';

create or replace function public.find_post_metrics_due(p_now timestamptz, p_limit integer)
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
    select sp.id, sp.user_id, sp.published_at, sp.publish_outcomes, w.metrics_window
    from public.scheduled_posts sp
    join windows w
      on sp.published_at <= p_now - make_interval(hours => w.start_hours)
     and sp.published_at > p_now - make_interval(hours => w.start_hours + 72)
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
     and sp.published_at > p_now - make_interval(hours => w.start_hours + 72)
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
  join (values ('3d', 72), ('7d', 168), ('28d', 672)) w(metrics_window, start_hours)
    on sp.published_at > p_now - make_interval(hours => w.start_hours + 72)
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

create or replace function public.claim_post_metrics_refresh(
  p_user_id uuid,
  p_targets jsonb,
  p_now timestamptz,
  p_min_age interval,
  p_series boolean
)
returns table (post_id uuid, provider text, external_id text)
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.post_metrics_latest (post_id, user_id, provider, account_id, external_id)
  select t.post_id, p_user_id, t.provider, t.account_id, t.external_id
  from jsonb_to_recordset(p_targets) as t(post_id uuid, provider text, account_id text, external_id text)
  join public.scheduled_posts sp on sp.id = t.post_id and sp.user_id = p_user_id
  on conflict on constraint post_metrics_latest_post_id_provider_external_id_key do nothing;

  return query
  update public.post_metrics_latest l
  set refresh_claimed_at = case when p_series then l.refresh_claimed_at else p_now end,
      series_claimed_at = case when p_series then p_now else l.series_claimed_at end,
      account_id = t.account_id
  from jsonb_to_recordset(p_targets) as t(post_id uuid, provider text, account_id text, external_id text)
  where l.user_id = p_user_id
    and l.post_id = t.post_id
    and l.provider = t.provider
    and l.external_id = t.external_id
    and (
      (not p_series
        and (l.fetched_at is null or l.fetched_at <= p_now - p_min_age)
        and (l.refresh_claimed_at is null or l.refresh_claimed_at <= p_now - interval '2 minutes'))
      or (p_series
        and (l.series_fetched_at is null or l.series_fetched_at <= p_now - p_min_age)
        and (l.series_claimed_at is null or l.series_claimed_at <= p_now - interval '2 minutes'))
    )
  returning l.post_id, l.provider, l.external_id;
end;
$$;

create or replace function public.reset_post_metrics_windows(p_user_id uuid, p_account_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.post_metrics_done pmd
  using public.post_metrics pm
  where pmd.post_id = pm.post_id
    and pmd.metrics_window = pm.metrics_window
    and pm.user_id = p_user_id
    and pm.provider = 'youtube'
    and pm.account_id = p_account_id
    and (pm.analytics_status is null or pm.analytics_status = 'scope_missing');

  update public.post_metrics pm
  set analytics_status = 'no_data'
  where pm.user_id = p_user_id
    and pm.provider = 'youtube'
    and pm.account_id = p_account_id
    and pm.analytics_status = 'scope_missing'
    and not exists (
      select 1
      from public.scheduled_posts sp
      join (values ('3d', 72), ('7d', 168), ('28d', 672)) w(metrics_window, start_hours)
        on w.metrics_window = pm.metrics_window
      where sp.id = pm.post_id
        and sp.published_at <= now() - make_interval(hours => w.start_hours)
        and sp.published_at > now() - make_interval(hours => w.start_hours + 72)
    );
end;
$$;

alter function public.find_post_metrics_due(timestamptz, integer) set statement_timeout = '30s';
alter function public.find_user_post_metrics_due(uuid, timestamptz, integer) set statement_timeout = '30s';
alter function public.plan_metrics_alarm(uuid, timestamptz, boolean) set statement_timeout = '30s';
alter function public.claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean) set statement_timeout = '30s';

do $$
begin
  revoke execute on function public.find_post_metrics_due(timestamptz, integer) from public;
  revoke execute on function public.find_user_post_metrics_due(uuid, timestamptz, integer) from public;
  revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from public;
  revoke execute on function public.claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.find_post_metrics_due(timestamptz, integer) from anon;
    revoke execute on function public.find_user_post_metrics_due(uuid, timestamptz, integer) from anon;
    revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from anon;
    revoke execute on function public.claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.find_post_metrics_due(timestamptz, integer) from authenticated;
    revoke execute on function public.find_user_post_metrics_due(uuid, timestamptz, integer) from authenticated;
    revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from authenticated;
    revoke execute on function public.claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.find_post_metrics_due(timestamptz, integer) to service_role;
    grant execute on function public.find_user_post_metrics_due(uuid, timestamptz, integer) to service_role;
    grant execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) to service_role;
    grant execute on function public.claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean) to service_role;
  end if;
end $$;
