create table if not exists public.persona_skills (
  persona_id uuid not null,
  user_id uuid not null,
  slug text not null,
  name text not null,
  description text not null,
  version integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_persona_id_fkey') then
    alter table public.persona_skills
      add constraint persona_skills_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_user_id_fkey') then
    alter table public.persona_skills
      add constraint persona_skills_user_id_fkey
      foreign key (user_id) references public.user_profiles(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_slug_check') then
    alter table public.persona_skills
      add constraint persona_skills_slug_check check (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_name_check') then
    alter table public.persona_skills
      add constraint persona_skills_name_check check (char_length(name) between 1 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_description_check') then
    alter table public.persona_skills
      add constraint persona_skills_description_check check (char_length(description) between 1 and 500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_version_check') then
    alter table public.persona_skills
      add constraint persona_skills_version_check check (version > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_skills_persona_slug_key') then
    alter table public.persona_skills
      add constraint persona_skills_persona_slug_key unique (persona_id, slug);
  end if;
end $$;

create index if not exists persona_skills_user_idx
  on public.persona_skills (user_id);

alter table public.persona_skills enable row level security;
revoke all on table public.persona_skills from public, anon, authenticated;

create table if not exists public.persona_skill_import (
  persona_id uuid not null,
  user_id uuid not null,
  slug text not null,
  name text not null,
  description text not null,
  body text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (persona_id, slug)
);

create table if not exists public.persona_learning_import (
  id uuid primary key,
  persona_id uuid not null,
  user_id uuid not null,
  content text not null,
  pinned boolean not null,
  created_at timestamptz not null
);

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'persona_prompts')
    and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'user_prompts') then
    execute $sql$
      insert into public.persona_skill_import (persona_id, user_id, slug, name, description, body, created_at, updated_at)
      select
        pp.persona_id,
        p.user_id,
        up.slug,
        up.title,
        up.title,
        up.body,
        up.created_at,
        up.updated_at
      from public.persona_prompts pp
      join public.personas p on p.id = pp.persona_id
      join public.user_prompts up on up.id = pp.prompt_id and up.owner_id = p.user_id
      on conflict (persona_id, slug) do nothing
    $sql$;
  end if;

  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'persona_memories') then
    execute $sql$
      insert into public.persona_learning_import (id, persona_id, user_id, content, pinned, created_at)
      select pm.id, pm.persona_id, pm.user_id, pm.content, pm.pinned, pm.created_at
      from public.persona_memories pm
      on conflict (id) do nothing
    $sql$;
  end if;
end $$;

alter table public.persona_skill_import enable row level security;
alter table public.persona_learning_import enable row level security;
revoke all on table public.persona_skill_import from public, anon, authenticated;
revoke all on table public.persona_learning_import from public, anon, authenticated;

drop function if exists public.set_prompt_personas(uuid, uuid, uuid[]);
drop table if exists public.persona_prompts;
drop table if exists public.persona_memories;
