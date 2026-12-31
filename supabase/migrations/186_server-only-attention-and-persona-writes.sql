alter table public.persona_default_accounts enable row level security;
drop policy if exists persona_default_accounts_owner_all on public.persona_default_accounts;
drop policy if exists persona_default_accounts_select_own on public.persona_default_accounts;
create policy persona_default_accounts_select_own on public.persona_default_accounts
  for select to authenticated
  using (
    exists (
      select 1 from public.personas p
      where p.id = persona_default_accounts.persona_id
        and p.user_id = auth.uid()
    )
  );
revoke all on table public.persona_default_accounts from public, anon, authenticated;
grant select on table public.persona_default_accounts to authenticated;
grant select, insert, update, delete on table public.persona_default_accounts to service_role;

drop policy if exists slot_attention_dismissals_insert_own on public.slot_attention_dismissals;
drop policy if exists slot_attention_dismissals_delete_own on public.slot_attention_dismissals;
revoke all on table public.slot_attention_dismissals from public, anon, authenticated;
grant select on table public.slot_attention_dismissals to authenticated;
grant select, insert, delete on table public.slot_attention_dismissals to service_role;

drop policy if exists attention_mutes_insert_own on public.attention_mutes;
drop policy if exists attention_mutes_delete_own on public.attention_mutes;
revoke all on table public.attention_mutes from public, anon, authenticated;
grant select on table public.attention_mutes to authenticated;
grant select, insert, delete on table public.attention_mutes to service_role;
