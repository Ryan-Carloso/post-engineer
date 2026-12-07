create table if not exists public.persona_memories (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null,
  user_id uuid not null,
  kind text not null,
  content text not null,
  source text not null,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_memories_persona_id_fkey') then
    alter table public.persona_memories
      add constraint persona_memories_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_memories_kind_check') then
    alter table public.persona_memories
      add constraint persona_memories_kind_check
      check (kind in ('learning', 'decision', 'note'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_memories_content_check') then
    alter table public.persona_memories
      add constraint persona_memories_content_check
      check (char_length(content) between 1 and 1000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_memories_source_check') then
    alter table public.persona_memories
      add constraint persona_memories_source_check
      check (char_length(source) between 1 and 60);
  end if;
end $$;

create index if not exists persona_memories_persona_recent_idx
  on public.persona_memories (persona_id, pinned desc, created_at desc);

create index if not exists persona_memories_user_idx
  on public.persona_memories (user_id);

alter table public.persona_memories enable row level security;

revoke all on table public.persona_memories from anon, authenticated;
