create table if not exists public.live_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid,
  title text not null,
  description text not null default '',
  status text not null default 'created',
  pairing_code_hash text,
  pairing_expires_at timestamptz,
  pairing_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'live_sessions_user_id_fkey') then
    alter table public.live_sessions
      add constraint live_sessions_user_id_fkey
      foreign key (user_id) references public.user_profiles(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_sessions_persona_id_fkey') then
    alter table public.live_sessions
      add constraint live_sessions_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_sessions_status_check') then
    alter table public.live_sessions
      add constraint live_sessions_status_check
      check (status in ('created', 'live', 'ended', 'failed'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_sessions_title_check') then
    alter table public.live_sessions
      add constraint live_sessions_title_check
      check (char_length(title) between 1 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_sessions_description_check') then
    alter table public.live_sessions
      add constraint live_sessions_description_check
      check (char_length(description) <= 5000);
  end if;
end $$;

create unique index if not exists live_sessions_one_active_per_user_idx
  on public.live_sessions (user_id)
  where status in ('created', 'live');

create index if not exists live_sessions_user_recent_idx
  on public.live_sessions (user_id, created_at desc);

create unique index if not exists live_sessions_pairing_code_hash_idx
  on public.live_sessions (pairing_code_hash)
  where pairing_code_hash is not null;

alter table public.live_sessions enable row level security;

revoke all on table public.live_sessions from anon, authenticated;

create table if not exists public.live_destinations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  external_id text,
  external_stream_id text,
  status text not null default 'pending',
  encrypted_connection text,
  permalink text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'live_destinations_user_id_fkey') then
    alter table public.live_destinations
      add constraint live_destinations_user_id_fkey
      foreign key (user_id) references public.user_profiles(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_destinations_session_id_fkey') then
    alter table public.live_destinations
      add constraint live_destinations_session_id_fkey
      foreign key (session_id) references public.live_sessions(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_destinations_provider_check') then
    alter table public.live_destinations
      add constraint live_destinations_provider_check
      check (provider in ('youtube', 'facebook', 'rumble'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_destinations_status_check') then
    alter table public.live_destinations
      add constraint live_destinations_status_check
      check (status in ('pending', 'ready', 'failed', 'ended'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_destinations_session_provider_key') then
    alter table public.live_destinations
      add constraint live_destinations_session_provider_key
      unique (session_id, provider);
  end if;
end $$;

create index if not exists live_destinations_session_idx
  on public.live_destinations (session_id);

create index if not exists live_destinations_user_idx
  on public.live_destinations (user_id);

alter table public.live_destinations enable row level security;

revoke all on table public.live_destinations from anon, authenticated;

alter table public.social_accounts
  add column if not exists encrypted_rumble_live_connection text;
