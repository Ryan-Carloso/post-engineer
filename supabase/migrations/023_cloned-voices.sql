create table if not exists public.cloned_voices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'ready', 'failed')),
  consent_at timestamptz not null,
  storage_path text not null,
  engine_voice_key text not null,
  language text not null,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cloned_voices_user_voice_key_unique unique (user_id, engine_voice_key)
);

create index if not exists cloned_voices_user_id_status_idx
  on public.cloned_voices (user_id, status);

alter table public.cloned_voices enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'cloned_voices'
      and policyname = 'cloned_voices_owner_all'
  ) then
    create policy "cloned_voices_owner_all"
      on public.cloned_voices
      for all
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;
end $$;
