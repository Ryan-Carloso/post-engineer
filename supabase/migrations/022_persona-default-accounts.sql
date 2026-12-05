create table if not exists public.persona_default_accounts (
  persona_id uuid not null references public.personas(id) on delete cascade,
  provider text not null,
  provider_account_id text not null,
  created_at timestamptz not null default now(),
  primary key (persona_id, provider, provider_account_id)
);

create index if not exists persona_default_accounts_persona_provider_idx
  on public.persona_default_accounts (persona_id, provider);

alter table public.persona_default_accounts enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'persona_default_accounts'
      and policyname = 'persona_default_accounts_owner_all'
  ) then
    create policy "persona_default_accounts_owner_all"
      on public.persona_default_accounts
      for all
      using (
        exists (
          select 1 from public.personas p
          where p.id = persona_default_accounts.persona_id
            and p.user_id = auth.uid()
        )
      )
      with check (
        exists (
          select 1 from public.personas p
          where p.id = persona_default_accounts.persona_id
            and p.user_id = auth.uid()
        )
      );
  end if;
end $$;
