
create table if not exists public.persona_personality_import (
  persona_id uuid primary key,
  user_id uuid not null,
  bible jsonb,
  bible_updated_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.persona_personality_import_versions (
  persona_id uuid not null,
  user_id uuid not null,
  version integer not null,
  bible jsonb not null,
  author text not null,
  reason text,
  evidence_post_ids uuid[],
  restored_from integer,
  created_at timestamptz not null,
  primary key (persona_id, version)
);

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'personas') then
    execute $sql$
      insert into public.persona_personality_import (persona_id, user_id, bible, bible_updated_at)
      select id, user_id, bible, bible_updated_at from public.personas
      where bible is not null
      on conflict (persona_id) do nothing
    $sql$;
  end if;
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'persona_bible_versions') then
    execute $sql$
      insert into public.persona_personality_import_versions (persona_id, user_id, version, bible, author, reason, evidence_post_ids, restored_from, created_at)
      select persona_id, user_id, version, bible, author, reason, evidence_post_ids, restored_from, created_at
      from public.persona_bible_versions
      on conflict (persona_id, version) do nothing
    $sql$;
  end if;
end $$;

alter table public.persona_personality_import enable row level security;
alter table public.persona_personality_import_versions enable row level security;
revoke all on table public.persona_personality_import from public, anon, authenticated;
revoke all on table public.persona_personality_import_versions from public, anon, authenticated;

drop function if exists public.decide_persona_bible_proposal(uuid, uuid, text, jsonb, timestamptz, text, uuid[]);
drop function if exists public.propose_persona_bible_change(uuid, uuid, uuid, jsonb, text, text);
drop function if exists public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer);
drop table if exists public.persona_bible_versions;
drop table if exists public.persona_bible_proposals;

create table if not exists public.persona_personality_versions (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null,
  user_id uuid not null,
  version integer not null,
  author text not null,
  reason text,
  evidence_post_ids uuid[],
  restored_from integer,
  write_id uuid not null,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_persona_id_fkey') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_user_id_fkey') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_user_id_fkey
      foreign key (user_id) references public.user_profiles(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_version_check') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_version_check check (version > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_author_check') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_author_check check (author in ('owner', 'agent', 'migration'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_reason_check') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_reason_check check (reason is null or char_length(reason) between 1 and 200);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_evidence_check') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_evidence_check check (
        evidence_post_ids is null
        or (cardinality(evidence_post_ids) between 1 and 20 and array_position(evidence_post_ids, null) is null)
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_restored_from_check') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_restored_from_check
      check (restored_from is null or (restored_from > 0 and restored_from < version));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_persona_version_key') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_persona_version_key unique (persona_id, version);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_versions_persona_write_key') then
    alter table public.persona_personality_versions
      add constraint persona_personality_versions_persona_write_key unique (persona_id, write_id);
  end if;
end $$;

create index if not exists persona_personality_versions_user_idx
  on public.persona_personality_versions (user_id);

alter table public.persona_personality_versions enable row level security;
revoke all on table public.persona_personality_versions from public, anon, authenticated;

create table if not exists public.persona_personality_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid not null,
  experiment_id uuid not null,
  changes jsonb not null,
  layer text not null,
  status text not null,
  reason text not null,
  proposed_markdown text not null,
  base_version integer,
  decided_by text,
  applied_version integer,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_user_id_fkey') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_user_id_fkey
      foreign key (user_id) references public.user_profiles(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_persona_id_fkey') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_experiment_id_fkey') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_experiment_id_fkey
      foreign key (experiment_id) references public.experiments(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_experiment_key') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_experiment_key unique (experiment_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_changes_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_changes_check check (
        jsonb_typeof(changes) = 'object'
        and changes <> '{}'::jsonb
        and not (changes ? 'version')
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_layer_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_layer_check check (layer in ('core', 'style'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_status_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_status_check check (status in ('pending', 'applied', 'rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_decided_by_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_decided_by_check check (decided_by is null or decided_by in ('owner', 'auto'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_reason_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_reason_check check (char_length(reason) between 1 and 200);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_decision_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_decision_check check (
        status = 'pending' and decided_by is null and decided_at is null and applied_version is null
        or status = 'applied' and decided_by is not null and decided_at is not null and applied_version is not null and applied_version > 0
        or status = 'rejected' and decided_by = 'owner' and decided_at is not null and applied_version is null
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_auto_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_auto_check check (decided_by is distinct from 'auto' or layer = 'style');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_personality_proposals_base_version_check') then
    alter table public.persona_personality_proposals
      add constraint persona_personality_proposals_base_version_check check (base_version is null or base_version > 0);
  end if;
end $$;

create index if not exists persona_personality_proposals_persona_idx
  on public.persona_personality_proposals (persona_id, created_at desc);
create index if not exists persona_personality_proposals_user_idx
  on public.persona_personality_proposals (user_id);

alter table public.persona_personality_proposals enable row level security;
revoke all on table public.persona_personality_proposals from public, anon, authenticated;

alter table public.personas
  add column if not exists personality_version integer;
alter table public.personas
  add column if not exists personality_updated_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'personas_personality_version_check') then
    alter table public.personas
      add constraint personas_personality_version_check check (personality_version is null or personality_version > 0);
  end if;
  alter table public.personas drop constraint if exists personas_bible_object_check;
end $$;

alter table public.personas drop column if exists bible;
alter table public.personas drop column if exists bible_updated_at;
