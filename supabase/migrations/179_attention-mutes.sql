create table if not exists public.attention_mutes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider text not null,
  account_id text not null,
  code text not null,
  created_at timestamptz not null default now(),
  constraint attention_mutes_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint attention_mutes_cause_key unique (user_id, provider, account_id, code),
  constraint attention_mutes_provider_check check (char_length(provider) between 1 and 64),
  constraint attention_mutes_account_id_check check (char_length(account_id) <= 256),
  constraint attention_mutes_code_check check (char_length(code) between 1 and 128)
);

alter table public.attention_mutes enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'attention_mutes'
      and policyname = 'attention_mutes_select_own'
  ) then
    create policy attention_mutes_select_own on public.attention_mutes
      for select to authenticated using (auth.uid() = user_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'attention_mutes'
      and policyname = 'attention_mutes_insert_own'
  ) then
    create policy attention_mutes_insert_own on public.attention_mutes
      for insert to authenticated with check (auth.uid() = user_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'attention_mutes'
      and policyname = 'attention_mutes_delete_own'
  ) then
    create policy attention_mutes_delete_own on public.attention_mutes
      for delete to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.attention_mutes from public;
revoke all on table public.attention_mutes from anon;
revoke all on table public.attention_mutes from authenticated;
grant select, insert, delete on table public.attention_mutes to authenticated;
grant select on table public.attention_mutes to service_role;
