create table if not exists public.slot_attention_dismissals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  slot_id uuid not null,
  provider text not null,
  account_id text not null default '',
  code text not null,
  created_at timestamptz not null default now(),
  constraint slot_attention_dismissals_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint slot_attention_dismissals_slot_id_fkey
    foreign key (slot_id) references public.scheduled_posts(id) on delete cascade,
  constraint slot_attention_dismissals_leg_key unique (user_id, slot_id, provider, account_id, code),
  constraint slot_attention_dismissals_provider_check check (char_length(provider) between 1 and 64),
  constraint slot_attention_dismissals_account_id_check check (char_length(account_id) <= 256),
  constraint slot_attention_dismissals_code_check check (char_length(code) between 1 and 128)
);

create index if not exists slot_attention_dismissals_user_idx
  on public.slot_attention_dismissals (user_id, slot_id);

alter table public.slot_attention_dismissals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'slot_attention_dismissals'
      and policyname = 'slot_attention_dismissals_select_own'
  ) then
    create policy slot_attention_dismissals_select_own on public.slot_attention_dismissals
      for select to authenticated using (auth.uid() = user_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'slot_attention_dismissals'
      and policyname = 'slot_attention_dismissals_insert_own'
  ) then
    create policy slot_attention_dismissals_insert_own on public.slot_attention_dismissals
      for insert to authenticated with check (auth.uid() = user_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'slot_attention_dismissals'
      and policyname = 'slot_attention_dismissals_delete_own'
  ) then
    create policy slot_attention_dismissals_delete_own on public.slot_attention_dismissals
      for delete to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.slot_attention_dismissals from public;
revoke all on table public.slot_attention_dismissals from anon;
revoke all on table public.slot_attention_dismissals from authenticated;
grant select, insert, delete on table public.slot_attention_dismissals to authenticated;
