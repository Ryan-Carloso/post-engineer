create table if not exists public.persona_bible_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid not null,
  experiment_id uuid not null,
  changes jsonb not null,
  layer text not null,
  status text not null,
  reason text not null,
  decided_by text,
  applied_version integer,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint persona_bible_proposals_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint persona_bible_proposals_persona_id_fkey
    foreign key (persona_id) references public.personas(id) on delete cascade,
  constraint persona_bible_proposals_experiment_id_fkey
    foreign key (experiment_id) references public.experiments(id) on delete cascade,
  constraint persona_bible_proposals_experiment_key unique (experiment_id),
  constraint persona_bible_proposals_changes_check check (
    jsonb_typeof(changes) = 'object'
    and changes <> '{}'::jsonb
    and not (changes ? 'version')
  ),
  constraint persona_bible_proposals_layer_check check (layer in ('core', 'style')),
  constraint persona_bible_proposals_status_check check (status in ('pending', 'applied', 'rejected')),
  constraint persona_bible_proposals_decided_by_check check (decided_by is null or decided_by in ('owner', 'auto')),
  constraint persona_bible_proposals_reason_check check (char_length(reason) between 1 and 200),
  constraint persona_bible_proposals_decision_check check (
    status = 'pending' and decided_by is null and decided_at is null and applied_version is null
    or status = 'applied' and decided_by is not null and decided_at is not null and applied_version is not null and applied_version > 0
    or status = 'rejected' and decided_by = 'owner' and decided_at is not null and applied_version is null
  ),
  constraint persona_bible_proposals_auto_check check (decided_by is distinct from 'auto' or layer = 'style'),
  constraint persona_bible_proposals_layer_matches_changes_check check (
    layer = case
      when changes ?| array['summary', 'backstory', 'audience', 'values', 'avoid'] then 'core'
      else 'style'
    end
  )
);

create index if not exists persona_bible_proposals_persona_idx
  on public.persona_bible_proposals (persona_id, created_at desc);

create index if not exists persona_bible_proposals_user_idx
  on public.persona_bible_proposals (user_id);

alter table public.persona_bible_proposals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'persona_bible_proposals' and policyname = 'persona_bible_proposals_select_own'
  ) then
    create policy persona_bible_proposals_select_own on public.persona_bible_proposals
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.persona_bible_proposals from public;
revoke all on table public.persona_bible_proposals from anon;
revoke all on table public.persona_bible_proposals from authenticated;
grant select on table public.persona_bible_proposals to authenticated;

create or replace function public.propose_persona_bible_change(
  p_user_id uuid,
  p_persona_id uuid,
  p_experiment_id uuid,
  p_changes jsonb,
  p_layer text,
  p_reason text
)
returns setof public.persona_bible_proposals
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_experiment public.experiments%rowtype;
  v_id uuid;
begin
  if not exists (select 1 from public.personas p where p.id = p_persona_id and p.user_id = p_user_id) then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;
  select * into v_experiment from public.experiments e
  where e.id = p_experiment_id and e.user_id = p_user_id and e.persona_id = p_persona_id;
  if not found then
    raise exception 'test not found for this persona' using errcode = 'PT422';
  end if;
  if v_experiment.status <> 'finished' or v_experiment.result ->> 'label' is distinct from 'clear' then
    raise exception 'only a finished test with a clear result backs a proposal' using errcode = 'PT422';
  end if;
  if exists (select 1 from public.persona_bible_proposals pr where pr.experiment_id = p_experiment_id) then
    raise exception 'this test already backs a proposal' using errcode = 'PT409';
  end if;
  insert into public.persona_bible_proposals (user_id, persona_id, experiment_id, changes, layer, status, reason)
  values (p_user_id, p_persona_id, p_experiment_id, p_changes, p_layer, 'pending', p_reason)
  returning id into v_id;
  return query select * from public.persona_bible_proposals pr where pr.id = v_id;
end;
$$;

create or replace function public.decide_persona_bible_proposal(
  p_user_id uuid,
  p_proposal_id uuid,
  p_decided_by text,
  p_bible jsonb,
  p_base_bible_updated_at timestamptz,
  p_reason text,
  p_evidence_post_ids uuid[]
)
returns setof public.persona_bible_proposals
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_proposal public.persona_bible_proposals%rowtype;
  v_saved_at timestamptz;
  v_version integer;
begin
  if p_decided_by is null or p_decided_by not in ('owner', 'auto') then
    raise exception 'decided_by must be owner or auto' using errcode = 'PT400';
  end if;
  select * into v_proposal from public.persona_bible_proposals pr
  where pr.id = p_proposal_id and pr.user_id = p_user_id
  for update;
  if not found then
    raise exception 'proposal not found' using errcode = 'PT404';
  end if;
  if v_proposal.status <> 'pending' then
    raise exception 'the proposal was already decided' using errcode = 'PT409';
  end if;
  if p_bible is null then
    if p_decided_by <> 'owner' then
      raise exception 'only the owner rejects a proposal' using errcode = 'PT400';
    end if;
    update public.persona_bible_proposals
       set status = 'rejected', decided_by = 'owner', decided_at = now()
     where id = p_proposal_id;
    return query select * from public.persona_bible_proposals pr where pr.id = p_proposal_id;
    return;
  end if;
  select p.bible_updated_at into v_saved_at
  from public.personas p
  where p.id = v_proposal.persona_id and p.user_id = p_user_id
  for update;
  if not found then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;
  if v_saved_at is distinct from p_base_bible_updated_at then
    raise exception 'the bible changed since the proposal was read' using errcode = 'PT412';
  end if;
  select saved.version into v_version
  from public.save_persona_bible(v_proposal.persona_id, p_user_id, p_bible, 'agent', p_reason, p_evidence_post_ids, null) as saved;
  if v_version is null then
    raise exception 'the bible save kept no version' using errcode = 'PT500';
  end if;
  update public.persona_bible_proposals
     set status = 'applied', decided_by = p_decided_by, decided_at = now(), applied_version = v_version
   where id = p_proposal_id;
  return query select * from public.persona_bible_proposals pr where pr.id = p_proposal_id;
end;
$$;

alter function public.propose_persona_bible_change(uuid, uuid, uuid, jsonb, text, text) set statement_timeout = '30s';
alter function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) set statement_timeout = '30s';

revoke execute on function public.propose_persona_bible_change(uuid, uuid, uuid, jsonb, text, text) from public;
revoke execute on function public.propose_persona_bible_change(uuid, uuid, uuid, jsonb, text, text) from anon;
revoke execute on function public.propose_persona_bible_change(uuid, uuid, uuid, jsonb, text, text) from authenticated;
grant execute on function public.propose_persona_bible_change(uuid, uuid, uuid, jsonb, text, text) to service_role;
revoke execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) from public;
revoke execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) from anon;
revoke execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) from authenticated;
grant execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) to service_role;

update public.experiments set status = 'queued' where status = 'awaiting_owner';

alter table public.experiments drop constraint if exists experiments_status_check;
alter table public.experiments add constraint experiments_status_check
  check (status in ('queued', 'running', 'finished', 'stopped'));

alter table public.experiments drop constraint if exists experiments_lifecycle_check;
alter table public.experiments add constraint experiments_lifecycle_check check (
  status = 'queued' and started_at is null and ended_at is null
  or status = 'running' and started_at is not null and ended_at is null
  or status = 'finished' and started_at is not null and ended_at is not null
  or status = 'stopped' and ended_at is not null
);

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
      and e.status = 'queued'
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

alter function public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer) set statement_timeout = '30s';
