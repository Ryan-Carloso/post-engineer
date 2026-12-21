
create table if not exists public.persona_identity_card_versions (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null,
  user_id uuid not null,
  version integer not null,
  card jsonb,
  author text not null,
  restored_from integer,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_persona_id_fkey') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_user_id_fkey') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_user_id_fkey
      foreign key (user_id) references public.user_profiles(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_version_check') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_version_check check (version > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_card_check') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_card_check check (card is null or jsonb_typeof(card) = 'object');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_author_check') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_author_check check (author in ('owner', 'agent', 'migration'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_restored_from_check') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_restored_from_check
      check (restored_from is null or (restored_from > 0 and restored_from < version));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_identity_card_versions_persona_version_key') then
    alter table public.persona_identity_card_versions
      add constraint persona_identity_card_versions_persona_version_key unique (persona_id, version);
  end if;
end $$;

create index if not exists persona_identity_card_versions_user_idx
  on public.persona_identity_card_versions (user_id);
create index if not exists persona_identity_card_versions_persona_idx
  on public.persona_identity_card_versions (persona_id, version desc);

alter table public.persona_identity_card_versions enable row level security;
revoke all on table public.persona_identity_card_versions from public, anon, authenticated;

insert into public.persona_identity_card_versions (persona_id, user_id, version, card, author, created_at)
select p.id, p.user_id, 1, p.identity_card, 'owner', coalesce(p.created_at, now())
from public.personas p
where p.identity_card is not null
  and not exists (
    select 1 from public.persona_identity_card_versions v where v.persona_id = p.id
  );
