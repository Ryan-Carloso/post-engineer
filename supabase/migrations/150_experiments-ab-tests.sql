create table if not exists public.experiments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid not null,
  provider text not null,
  account_id text not null,
  variable text not null,
  metric text not null,
  hypothesis text not null,
  variant_a_name text not null,
  variant_a_description text not null,
  variant_b_name text not null,
  variant_b_description text not null,
  thumbnail_tag text,
  target_per_variant integer not null,
  status text not null,
  queue_position bigint generated always as identity,
  stopped_by text,
  result jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  constraint experiments_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint experiments_persona_id_fkey
    foreign key (persona_id) references public.personas(id) on delete cascade,
  constraint experiments_provider_check check (provider in ('youtube')),
  constraint experiments_account_id_check check (char_length(btrim(account_id)) between 1 and 200),
  constraint experiments_variable_check check (variable in ('hook', 'thumbnail', 'title')),
  constraint experiments_metric_check check (metric in ('retention', 'views_lift')),
  constraint experiments_variable_metric_check check (
    (variable = 'hook' and metric = 'retention')
    or (variable in ('thumbnail', 'title') and metric = 'views_lift')
  ),
  constraint experiments_hypothesis_check check (char_length(btrim(hypothesis)) between 1 and 300),
  constraint experiments_variant_names_check check (
    char_length(btrim(variant_a_name)) between 1 and 80
    and char_length(btrim(variant_b_name)) between 1 and 80
    and lower(btrim(variant_a_name)) <> lower(btrim(variant_b_name))
  ),
  constraint experiments_variant_descriptions_check check (
    char_length(btrim(variant_a_description)) between 1 and 500
    and char_length(btrim(variant_b_description)) between 1 and 500
  ),
  constraint experiments_thumbnail_tag_check check (
    thumbnail_tag is null
    or (variable = 'thumbnail' and thumbnail_tag in ('face', 'expression', 'text', 'arrow', 'xMark', 'circle', 'background'))
  ),
  constraint experiments_target_per_variant_check check (target_per_variant between 6 and 20),
  constraint experiments_status_check check (status in ('queued', 'awaiting_owner', 'running', 'finished', 'stopped')),
  constraint experiments_stopped_by_check check (
    (stopped_by is not null) = (status = 'stopped')
    and (stopped_by is null or stopped_by in ('owner', 'agent'))
  ),
  constraint experiments_result_check check ((result is not null) = (status = 'finished')),
  constraint experiments_lifecycle_check check (
    status in ('queued', 'awaiting_owner') and started_at is null and ended_at is null
    or status = 'running' and started_at is not null and ended_at is null
    or status = 'finished' and started_at is not null and ended_at is not null
    or status = 'stopped' and ended_at is not null
  )
);

create unique index if not exists experiments_one_running_idx
  on public.experiments (persona_id, provider, account_id)
  where status = 'running';

create index if not exists experiments_queue_idx
  on public.experiments (persona_id, provider, account_id, queue_position)
  where status = 'queued';

create index if not exists experiments_user_persona_idx
  on public.experiments (user_id, persona_id, queue_position desc);

create table if not exists public.experiment_assignments (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid not null,
  user_id uuid not null,
  arm text not null,
  arm_index integer not null,
  reserved_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint experiment_assignments_experiment_id_fkey
    foreign key (experiment_id) references public.experiments(id) on delete cascade,
  constraint experiment_assignments_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint experiment_assignments_arm_check check (arm in ('a', 'b')),
  constraint experiment_assignments_arm_index_check check (arm_index >= 1),
  constraint experiment_assignments_expiry_check check (expires_at > reserved_at),
  constraint experiment_assignments_arm_index_key unique (experiment_id, arm, arm_index)
);

alter table public.scheduled_posts add column if not exists experiment_assignment_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'scheduled_posts_experiment_assignment_id_fkey') then
    alter table public.scheduled_posts
      add constraint scheduled_posts_experiment_assignment_id_fkey
      foreign key (experiment_assignment_id) references public.experiment_assignments(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'scheduled_posts_experiment_assignment_id_key') then
    alter table public.scheduled_posts
      add constraint scheduled_posts_experiment_assignment_id_key unique (experiment_assignment_id);
  end if;
end $$;

alter table public.experiments enable row level security;
alter table public.experiment_assignments enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'experiments' and policyname = 'experiments_select_own'
  ) then
    create policy experiments_select_own on public.experiments
      for select to authenticated using (auth.uid() = user_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'experiment_assignments' and policyname = 'experiment_assignments_select_own'
  ) then
    create policy experiment_assignments_select_own on public.experiment_assignments
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.experiments from public;
revoke all on table public.experiments from anon;
revoke all on table public.experiments from authenticated;
grant select on table public.experiments to authenticated;
revoke all on table public.experiment_assignments from public;
revoke all on table public.experiment_assignments from anon;
revoke all on table public.experiment_assignments from authenticated;
grant select on table public.experiment_assignments to authenticated;

create or replace function public.experiment_lock_key(p_persona_id uuid, p_provider text, p_account_id text)
returns void
language sql
volatile
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('experiment:' || p_persona_id::text || ':' || p_provider || ':' || p_account_id, 0));
$$;

create or replace function public.experiment_start_next(p_persona_id uuid, p_provider text, p_account_id text)
returns void
language plpgsql
volatile
set search_path = public
as $$
begin
  perform public.experiment_lock_key(p_persona_id, p_provider, p_account_id);
  if exists (
    select 1 from public.experiments e
    where e.persona_id = p_persona_id and e.provider = p_provider and e.account_id = p_account_id and e.status = 'running'
  ) then
    return;
  end if;
  update public.experiments
     set status = 'running', started_at = now()
   where id = (
     select e.id from public.experiments e
     where e.persona_id = p_persona_id and e.provider = p_provider and e.account_id = p_account_id and e.status = 'queued'
     order by e.queue_position
     limit 1
   );
end;
$$;

create or replace function public.queue_experiment(
  p_user_id uuid,
  p_persona_id uuid,
  p_provider text,
  p_account_id text,
  p_variable text,
  p_metric text,
  p_hypothesis text,
  p_variant_a_name text,
  p_variant_a_description text,
  p_variant_b_name text,
  p_variant_b_description text,
  p_thumbnail_tag text,
  p_target_per_variant integer,
  p_queue_max integer
)
returns setof public.experiments
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_account_id text := btrim(p_account_id);
  v_id uuid;
begin
  if not exists (select 1 from public.personas p where p.id = p_persona_id and p.user_id = p_user_id) then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;
  if not exists (
    select 1 from public.persona_default_accounts d
    where d.persona_id = p_persona_id and d.provider = p_provider and d.provider_account_id = v_account_id
  ) then
    raise exception 'the account is not a publishing account of the persona' using errcode = 'PT422';
  end if;
  perform public.experiment_lock_key(p_persona_id, p_provider, v_account_id);
  if (
    select count(*) from public.experiments e
    where e.persona_id = p_persona_id and e.provider = p_provider and e.account_id = v_account_id
      and e.status in ('queued', 'awaiting_owner')
  ) >= p_queue_max then
    raise exception 'the test queue of this persona and account is full' using errcode = 'PT409';
  end if;
  insert into public.experiments (
    user_id, persona_id, provider, account_id, variable, metric, hypothesis,
    variant_a_name, variant_a_description, variant_b_name, variant_b_description,
    thumbnail_tag, target_per_variant, status
  )
  values (
    p_user_id, p_persona_id, p_provider, v_account_id, p_variable, p_metric, btrim(p_hypothesis),
    btrim(p_variant_a_name), btrim(p_variant_a_description), btrim(p_variant_b_name), btrim(p_variant_b_description),
    p_thumbnail_tag, p_target_per_variant, 'queued'
  )
  returning id into v_id;
  perform public.experiment_start_next(p_persona_id, p_provider, v_account_id);
  return query select * from public.experiments e where e.id = v_id;
end;
$$;

create or replace function public.assign_experiment_variant(
  p_user_id uuid,
  p_persona_id uuid,
  p_provider text,
  p_account_id text,
  p_hold_hours integer
)
returns setof public.experiment_assignments
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  c_metric_window constant interval := interval '7 days';
  c_measure_grace constant interval := interval '3 days';
  v_experiment public.experiments%rowtype;
  v_a integer;
  v_b integer;
  v_arm text;
  v_row public.experiment_assignments%rowtype;
begin
  if p_hold_hours is null or p_hold_hours < 1 then
    raise exception 'hold hours must be at least 1' using errcode = 'PT400';
  end if;
  if not exists (select 1 from public.personas p where p.id = p_persona_id and p.user_id = p_user_id) then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;
  if not exists (
    select 1 from public.persona_default_accounts d
    where d.persona_id = p_persona_id and d.provider = p_provider and d.provider_account_id = p_account_id
  ) then
    raise exception 'the account is not a publishing account of the persona' using errcode = 'PT422';
  end if;
  select * into v_experiment from public.experiments e
  where e.user_id = p_user_id and e.persona_id = p_persona_id and e.provider = p_provider
    and e.account_id = p_account_id and e.status = 'running'
  for update;
  if not found then
    return;
  end if;
  select count(*) filter (where a.arm = 'a'), count(*) filter (where a.arm = 'b')
    into v_a, v_b
  from public.experiment_assignments a
  left join public.scheduled_posts sp on sp.experiment_assignment_id = a.id
  where a.experiment_id = v_experiment.id
    and (
      sp.id is null and a.expires_at > now()
      or sp.id is not null and sp.status not in ('published', 'failed', 'expired', 'cancelled')
      or sp.status = 'published' and (
        sp.published_at > now() - (c_metric_window + c_measure_grace)
        or exists (
          select 1 from public.post_metrics pm
          where pm.post_id = sp.id
            and pm.provider = v_experiment.provider
            and pm.account_id = v_experiment.account_id
            and pm.metrics_window = '7d'
            and case v_experiment.metric
                  when 'retention' then pm.average_view_percentage is not null
                  else pm.views is not null
                end
        )
      )
    );
  if v_a >= v_experiment.target_per_variant and v_b >= v_experiment.target_per_variant then
    return;
  end if;
  v_arm := case
    when v_a >= v_experiment.target_per_variant then 'b'
    when v_b >= v_experiment.target_per_variant then 'a'
    when v_a < v_b then 'a'
    when v_b < v_a then 'b'
    when v_a % 2 = 0 then 'a'
    else 'b'
  end;
  insert into public.experiment_assignments (experiment_id, user_id, arm, arm_index, expires_at)
  values (
    v_experiment.id,
    p_user_id,
    v_arm,
    (select coalesce(max(a.arm_index), 0) + 1 from public.experiment_assignments a
      where a.experiment_id = v_experiment.id and a.arm = v_arm),
    now() + make_interval(hours => p_hold_hours)
  )
  returning * into v_row;
  return next v_row;
end;
$$;

create or replace function public.stop_experiment(p_user_id uuid, p_experiment_id uuid, p_stopped_by text)
returns setof public.experiments
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_experiment public.experiments%rowtype;
begin
  if p_stopped_by is null or p_stopped_by not in ('owner', 'agent') then
    raise exception 'stopped_by must be owner or agent' using errcode = 'PT400';
  end if;
  select * into v_experiment from public.experiments e
  where e.id = p_experiment_id and e.user_id = p_user_id
  for update;
  if not found then
    raise exception 'test not found' using errcode = 'PT404';
  end if;
  if v_experiment.status in ('finished', 'stopped') then
    raise exception 'the test already ended' using errcode = 'PT409';
  end if;
  update public.experiments
     set status = 'stopped', stopped_by = p_stopped_by, ended_at = now()
   where id = p_experiment_id;
  if v_experiment.status = 'running' then
    perform public.experiment_start_next(v_experiment.persona_id, v_experiment.provider, v_experiment.account_id);
  end if;
  return query select * from public.experiments e where e.id = p_experiment_id;
end;
$$;

create or replace function public.finish_experiment(p_user_id uuid, p_experiment_id uuid, p_result jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_experiment public.experiments%rowtype;
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object' then
    raise exception 'result must be an object' using errcode = 'PT400';
  end if;
  select * into v_experiment from public.experiments e
  where e.id = p_experiment_id and e.user_id = p_user_id and e.status = 'running'
  for update;
  if not found then
    return false;
  end if;
  update public.experiments
     set status = 'finished', result = p_result, ended_at = now()
   where id = p_experiment_id;
  perform public.experiment_start_next(v_experiment.persona_id, v_experiment.provider, v_experiment.account_id);
  return true;
end;
$$;

alter function public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer) set statement_timeout = '30s';
alter function public.assign_experiment_variant(uuid, uuid, text, text, integer) set statement_timeout = '30s';
alter function public.stop_experiment(uuid, uuid, text) set statement_timeout = '30s';
alter function public.finish_experiment(uuid, uuid, jsonb) set statement_timeout = '30s';

revoke execute on function public.experiment_lock_key(uuid, text, text) from public;
revoke execute on function public.experiment_lock_key(uuid, text, text) from anon;
revoke execute on function public.experiment_lock_key(uuid, text, text) from authenticated;
revoke execute on function public.experiment_start_next(uuid, text, text) from public;
revoke execute on function public.experiment_start_next(uuid, text, text) from anon;
revoke execute on function public.experiment_start_next(uuid, text, text) from authenticated;

revoke execute on function public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer) from public;
revoke execute on function public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer) from anon;
revoke execute on function public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer) from authenticated;
grant execute on function public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer) to service_role;
revoke execute on function public.assign_experiment_variant(uuid, uuid, text, text, integer) from public;
revoke execute on function public.assign_experiment_variant(uuid, uuid, text, text, integer) from anon;
revoke execute on function public.assign_experiment_variant(uuid, uuid, text, text, integer) from authenticated;
grant execute on function public.assign_experiment_variant(uuid, uuid, text, text, integer) to service_role;
revoke execute on function public.stop_experiment(uuid, uuid, text) from public;
revoke execute on function public.stop_experiment(uuid, uuid, text) from anon;
revoke execute on function public.stop_experiment(uuid, uuid, text) from authenticated;
grant execute on function public.stop_experiment(uuid, uuid, text) to service_role;
revoke execute on function public.finish_experiment(uuid, uuid, jsonb) from public;
revoke execute on function public.finish_experiment(uuid, uuid, jsonb) from anon;
revoke execute on function public.finish_experiment(uuid, uuid, jsonb) from authenticated;
grant execute on function public.finish_experiment(uuid, uuid, jsonb) to service_role;
