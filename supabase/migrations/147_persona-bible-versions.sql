create table if not exists public.persona_bible_versions (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null,
  user_id uuid not null,
  version integer not null,
  bible jsonb not null,
  author text not null,
  reason text,
  evidence_post_ids uuid[],
  restored_from integer,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_persona_id_fkey') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_version_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_version_check
      check (version > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_bible_object_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_bible_object_check
      check (jsonb_typeof(bible) = 'object');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_author_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_author_check
      check (author in ('owner', 'agent'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_reason_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_reason_check
      check (reason is null or char_length(reason) between 1 and 200);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_evidence_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_evidence_check
      check (
        evidence_post_ids is null
        or (cardinality(evidence_post_ids) between 1 and 20 and array_position(evidence_post_ids, null) is null)
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_restored_from_check') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_restored_from_check
      check (restored_from is null or (restored_from > 0 and restored_from < version));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_bible_versions_persona_version_key') then
    alter table public.persona_bible_versions
      add constraint persona_bible_versions_persona_version_key
      unique (persona_id, version);
  end if;
end $$;

create index if not exists persona_bible_versions_user_idx
  on public.persona_bible_versions (user_id);

alter table public.persona_bible_versions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'persona_bible_versions' and policyname = 'persona_bible_versions_select_own'
  ) then
    create policy persona_bible_versions_select_own on public.persona_bible_versions
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.persona_bible_versions from anon, authenticated;
grant select on table public.persona_bible_versions to authenticated;

insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, reason, created_at)
select persona.id, persona.user_id, 1, persona.bible, 'owner', 'initial', coalesce(persona.bible_updated_at, now())
from public.personas as persona
where persona.bible is not null
  and not exists (
    select 1 from public.persona_bible_versions as existing where existing.persona_id = persona.id
  );

drop function if exists public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[]);

create or replace function public.save_persona_bible(
  p_persona_id uuid,
  p_user_id uuid,
  p_bible jsonb,
  p_author text,
  p_reason text,
  p_evidence_post_ids uuid[],
  p_restored_from integer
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
  if p_bible is not null and jsonb_typeof(p_bible) is distinct from 'object' then
    raise exception 'bible must be an object' using errcode = 'PT400';
  end if;
  if p_bible is null and (p_reason is not null or p_evidence_post_ids is not null or p_restored_from is not null) then
    raise exception 'a cleared bible takes no reason, evidence or restored version' using errcode = 'PT400';
  end if;

  select persona.bible, persona.bible_updated_at
  into v_current_bible, v_current_saved_at
  from public.personas as persona
  where persona.id = p_persona_id and persona.user_id = p_user_id
  for update;
  if not found then
    raise exception 'persona not found' using errcode = 'PT404';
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

  if p_restored_from is null and p_reason is null and p_evidence_post_ids is null and v_newest_version is not null and v_newest_bible = p_bible then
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

  insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, reason, evidence_post_ids, restored_from, created_at)
  values (
    p_persona_id,
    p_user_id,
    coalesce(v_newest_version, 0) + 1,
    p_bible,
    p_author,
    p_reason,
    p_evidence_post_ids,
    p_restored_from,
    v_saved_at
  )
  returning persona_bible_versions.version into v_version;

  return query select v_version, v_saved_at;
end;
$$;

revoke execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer) from public;
revoke execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer) from anon;
revoke execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer) from authenticated;
grant execute on function public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer) to service_role;
