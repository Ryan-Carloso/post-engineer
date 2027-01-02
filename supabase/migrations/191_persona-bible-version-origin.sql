alter table public.persona_bible_versions
  add column if not exists origin text;

alter table public.persona_bible_versions
  add column if not exists proposal_id uuid;

update public.persona_bible_versions as v
set origin = coalesce(
      (
        select case when pr.decided_by = 'owner' then 'proposal_owner' else 'proposal_auto' end
        from public.persona_bible_proposals as pr
        where pr.persona_id = v.persona_id and pr.applied_version = v.version
        limit 1
      ),
      case when v.restored_from is not null then 'rollback' else 'direct' end
    ),
    proposal_id = (
      select pr.id
      from public.persona_bible_proposals as pr
      where pr.persona_id = v.persona_id and pr.applied_version = v.version
      limit 1
    )
where v.origin is null;

alter table public.persona_bible_versions
  alter column origin set default 'direct';

alter table public.persona_bible_versions
  alter column origin set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_origin_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_origin_check
      check (origin in ('direct', 'proposal_owner', 'proposal_auto', 'rollback'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_origin_shape_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_origin_shape_check
      check (
        origin = 'direct' and proposal_id is null and restored_from is null
        or origin = 'rollback' and proposal_id is null and restored_from is not null
        or origin in ('proposal_owner', 'proposal_auto') and proposal_id is not null and restored_from is null
      );
  end if;
end $$;

delete from public.persona_bible_versions as v
where v.id not in (
  select recent.id
  from public.persona_bible_versions as recent
  where recent.persona_id = v.persona_id
  order by recent.version desc
  limit 30
);

drop function if exists public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer);

create or replace function public.save_persona_bible(
  p_persona_id uuid,
  p_user_id uuid,
  p_bible jsonb,
  p_author text,
  p_reason text,
  p_evidence_post_ids uuid[],
  p_restored_from integer,
  p_origin text,
  p_proposal_id uuid
)
returns table (version integer, bible_updated_at timestamptz)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_current_bible jsonb;
  v_current_saved_at timestamptz;
  v_newest_version integer;
  v_newest_bible jsonb;
  v_version integer;
  v_saved_at timestamptz;
begin
  if p_author is null or p_author not in ('owner', 'agent') then
    raise exception 'author must be owner or agent' using errcode = 'PT400';
  end if;
  if p_origin is null or p_origin not in ('direct', 'proposal_owner', 'proposal_auto', 'rollback') then
    raise exception 'origin must be direct, proposal_owner, proposal_auto or rollback' using errcode = 'PT400';
  end if;
  if p_origin = 'direct' and (p_proposal_id is not null or p_restored_from is not null) then
    raise exception 'a direct save takes no proposal or restored version' using errcode = 'PT400';
  end if;
  if p_origin = 'rollback' and (p_proposal_id is not null or p_restored_from is null) then
    raise exception 'a rollback save takes a restored version and no proposal' using errcode = 'PT400';
  end if;
  if p_origin in ('proposal_owner', 'proposal_auto') and (p_proposal_id is null or p_restored_from is not null) then
    raise exception 'a proposal save takes its proposal and no restored version' using errcode = 'PT400';
  end if;
  if p_bible is not null and jsonb_typeof(p_bible) is distinct from 'object' then
    raise exception 'bible must be an object' using errcode = 'PT400';
  end if;
  if p_bible is null and (p_reason is not null or p_evidence_post_ids is not null or p_restored_from is not null or p_proposal_id is not null) then
    raise exception 'a cleared bible takes no reason, evidence, restored version or proposal' using errcode = 'PT400';
  end if;

  select persona.bible, persona.bible_updated_at
  into v_current_bible, v_current_saved_at
  from public.personas as persona
  where persona.id = p_persona_id and persona.user_id = p_user_id
  for update;
  if not found then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;

  if p_proposal_id is not null and not exists (
    select 1 from public.persona_bible_proposals as proposal
    where proposal.id = p_proposal_id and proposal.persona_id = p_persona_id and proposal.user_id = p_user_id
  ) then
    raise exception 'proposal not found for this persona' using errcode = 'PT400';
  end if;

  if p_restored_from is not null and not exists (
    select 1 from public.persona_bible_versions as existing
    where existing.persona_id = p_persona_id and existing.version = p_restored_from
  ) then
    raise exception 'restored version not found' using errcode = 'PT400';
  end if;

  if p_bible is null then
    update public.personas as persona
    set bible = null, bible_updated_at = null
    where persona.id = p_persona_id;
    return query select null::integer, null::timestamptz;
    return;
  end if;

  select existing.version, existing.bible
  into v_newest_version, v_newest_bible
  from public.persona_bible_versions as existing
  where existing.persona_id = p_persona_id
  order by existing.version desc
  limit 1;

  if p_origin = 'direct' and p_restored_from is null and p_reason is null and p_evidence_post_ids is null and v_newest_version is not null and v_newest_bible = p_bible then
    if v_current_bible is not distinct from p_bible then
      return query select v_newest_version, v_current_saved_at;
      return;
    end if;
    v_saved_at := now();
    update public.personas as persona
    set bible = p_bible, bible_updated_at = v_saved_at
    where persona.id = p_persona_id;
    return query select v_newest_version, v_saved_at;
    return;
  end if;

  v_saved_at := now();

  update public.personas as persona
  set bible = p_bible, bible_updated_at = v_saved_at
  where persona.id = p_persona_id;

  insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, reason, evidence_post_ids, restored_from, origin, proposal_id, created_at)
  values (
    p_persona_id,
    p_user_id,
    coalesce(v_newest_version, 0) + 1,
    p_bible,
    p_author,
    p_reason,
    p_evidence_post_ids,
    p_restored_from,
    p_origin,
    p_proposal_id,
    v_saved_at
  )
  returning persona_bible_versions.version into v_version;

  delete from public.persona_bible_versions as existing
  where existing.persona_id = p_persona_id
    and existing.id not in (
      select recent.id
      from public.persona_bible_versions as recent
      where recent.persona_id = p_persona_id
      order by recent.version desc
      limit 30
    );

  return query select v_version, v_saved_at;
end;
$$;

revoke execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid) from public;
revoke execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid) from anon;
revoke execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid) from authenticated;
grant execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid) to service_role;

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
  from public.save_persona_bible(
    v_proposal.persona_id, p_user_id, p_bible, 'agent', p_reason, p_evidence_post_ids, null,
    case when p_decided_by = 'owner' then 'proposal_owner' else 'proposal_auto' end,
    v_proposal.id
  ) as saved;
  if v_version is null then
    raise exception 'the bible save kept no version' using errcode = 'PT500';
  end if;
  update public.persona_bible_proposals
     set status = 'applied', decided_by = p_decided_by, decided_at = now(), applied_version = v_version
   where id = p_proposal_id;
  return query select * from public.persona_bible_proposals pr where pr.id = p_proposal_id;
end;
$$;

alter function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) set statement_timeout = '30s';

revoke execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) from public;
revoke execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) from anon;
revoke execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) from authenticated;
grant execute on function public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]) to service_role;
